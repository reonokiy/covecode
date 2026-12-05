use futures::{AsyncRead, AsyncWrite, FutureExt, future::BoxFuture};
#[cfg(not(target_os = "ios"))]
use libp2p::websocket as libp2p_websocket;
use libp2p::{
    PeerId,
    core::{
        Transport,
        multiaddr::{Multiaddr, Protocol},
        muxing::StreamMuxerBox,
        transport::{Boxed, DialOpts, ListenerId, TransportError, TransportEvent},
        upgrade::Version,
    },
    identity::Keypair,
    noise, yamux,
};
use std::{
    collections::VecDeque,
    future::{Ready, ready},
    io,
    net::{IpAddr, SocketAddr},
    pin::Pin,
    task::{Context, Poll},
};
use tokio::net::{TcpListener, TcpStream, lookup_host};
use tokio_util::compat::{Compat, TokioAsyncReadCompatExt};

const MAX_DNS_CANDIDATES: usize = 16;

#[derive(Clone, Copy)]
enum DnsFamily {
    Any,
    V4Prefer,
    V6Only,
}

enum DialHost {
    Ip(IpAddr),
    Dns { name: String, family: DnsFamily },
}

/// Tokio TCP transport using the OS DNS resolver (`getaddrinfo` via `tokio::net::lookup_host`).
/// Used on iOS instead of `libp2p-tcp`/`libp2p-dns`, which pull in macOS-only `SCDynamicStore` APIs.
#[derive(Default)]
pub(super) struct IosTcpTransport {
    listeners: Vec<(ListenerId, TcpListener)>,
    pending: VecDeque<TransportEvent<Ready<io::Result<Compat<TcpStream>>>, io::Error>>,
}

impl IosTcpTransport {
    pub(super) fn new() -> Self {
        Self::default()
    }
}

fn parse_dial_addr(addr: &Multiaddr) -> Option<(DialHost, u16)> {
    let mut protocols = addr.iter();
    let host = match protocols.next()? {
        Protocol::Ip4(ip) => DialHost::Ip(IpAddr::V4(ip)),
        Protocol::Ip6(ip) => DialHost::Ip(IpAddr::V6(ip)),
        Protocol::Dns(name) => DialHost::Dns {
            name: name.into_owned(),
            family: DnsFamily::Any,
        },
        Protocol::Dns4(name) => DialHost::Dns {
            name: name.into_owned(),
            family: DnsFamily::V4Prefer,
        },
        Protocol::Dns6(name) => DialHost::Dns {
            name: name.into_owned(),
            family: DnsFamily::V6Only,
        },
        _ => return None,
    };
    let Protocol::Tcp(port) = protocols.next()? else {
        return None;
    };
    match protocols.next() {
        None => Some((host, port)),
        Some(Protocol::P2p(_)) if protocols.next().is_none() => Some((host, port)),
        Some(_) => None,
    }
}

fn parse_listen_addr(addr: &Multiaddr) -> Option<SocketAddr> {
    let mut protocols = addr.iter();
    let ip = match protocols.next()? {
        Protocol::Ip4(ip) => IpAddr::V4(ip),
        Protocol::Ip6(ip) => IpAddr::V6(ip),
        _ => return None,
    };
    let Protocol::Tcp(port) = protocols.next()? else {
        return None;
    };
    if protocols.next().is_some() {
        return None;
    }
    Some(SocketAddr::new(ip, port))
}

fn ip_to_multiaddr(addr: SocketAddr) -> Multiaddr {
    Multiaddr::from(addr.ip()).with(Protocol::Tcp(addr.port()))
}

fn select_dns_candidates(
    resolved: impl IntoIterator<Item = SocketAddr>,
    family: DnsFamily,
) -> Vec<SocketAddr> {
    let all: Vec<SocketAddr> = resolved.into_iter().collect();
    match family {
        DnsFamily::Any => all,
        DnsFamily::V4Prefer => {
            let v4: Vec<SocketAddr> = all.iter().copied().filter(SocketAddr::is_ipv4).collect();
            if v4.is_empty() { all } else { v4 }
        }
        DnsFamily::V6Only => all.into_iter().filter(SocketAddr::is_ipv6).collect(),
    }
}

async fn connect_socket(addr: SocketAddr) -> io::Result<Compat<TcpStream>> {
    let stream = TcpStream::connect(addr).await?;
    let _ = stream.set_nodelay(true);
    Ok(stream.compat())
}

impl Transport for IosTcpTransport {
    type Output = Compat<TcpStream>;
    type Error = io::Error;
    type ListenerUpgrade = Ready<io::Result<Self::Output>>;
    type Dial = BoxFuture<'static, io::Result<Self::Output>>;

    fn listen_on(
        &mut self,
        id: ListenerId,
        addr: Multiaddr,
    ) -> Result<(), TransportError<Self::Error>> {
        let Some(socket_addr) = parse_listen_addr(&addr) else {
            return Err(TransportError::MultiaddrNotSupported(addr));
        };
        let listener = std::net::TcpListener::bind(socket_addr).map_err(TransportError::Other)?;
        listener
            .set_nonblocking(true)
            .map_err(TransportError::Other)?;
        let listener = TcpListener::from_std(listener).map_err(TransportError::Other)?;
        let local_addr = listener.local_addr().map_err(TransportError::Other)?;
        self.pending.push_back(TransportEvent::NewAddress {
            listener_id: id,
            listen_addr: ip_to_multiaddr(local_addr),
        });
        self.listeners.push((id, listener));
        Ok(())
    }

    fn remove_listener(&mut self, id: ListenerId) -> bool {
        let Some(index) = self
            .listeners
            .iter()
            .position(|(listener_id, _)| *listener_id == id)
        else {
            return false;
        };
        self.listeners.swap_remove(index);
        self.pending.push_back(TransportEvent::ListenerClosed {
            listener_id: id,
            reason: Ok(()),
        });
        true
    }

    fn dial(
        &mut self,
        addr: Multiaddr,
        _opts: DialOpts,
    ) -> Result<Self::Dial, TransportError<Self::Error>> {
        let Some((host, port)) = parse_dial_addr(&addr) else {
            return Err(TransportError::MultiaddrNotSupported(addr));
        };
        Ok(async move {
            match host {
                DialHost::Ip(ip) => connect_socket(SocketAddr::new(ip, port)).await,
                DialHost::Dns { name, family } => {
                    let resolved = lookup_host((name.as_str(), port)).await?;
                    let candidates = select_dns_candidates(resolved, family);
                    let mut last_error = None;
                    for candidate in candidates.into_iter().take(MAX_DNS_CANDIDATES) {
                        match connect_socket(candidate).await {
                            Ok(stream) => return Ok(stream),
                            Err(err) => last_error = Some(err),
                        }
                    }
                    Err(last_error.unwrap_or_else(|| {
                        io::Error::new(io::ErrorKind::AddrNotAvailable, "no resolved addresses")
                    }))
                }
            }
        }
        .boxed())
    }

    fn poll(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
    ) -> Poll<TransportEvent<Self::ListenerUpgrade, Self::Error>> {
        if let Some(event) = self.pending.pop_front() {
            return Poll::Ready(event);
        }
        let mut index = 0;
        while index < self.listeners.len() {
            let (listener_id, listener) = &self.listeners[index];
            let listener_id = *listener_id;
            match listener.poll_accept(cx) {
                Poll::Ready(Ok((stream, remote_addr))) => {
                    let _ = stream.set_nodelay(true);
                    let local_addr = match stream.local_addr().or_else(|_| listener.local_addr()) {
                        Ok(addr) => addr,
                        Err(error) => {
                            return Poll::Ready(TransportEvent::ListenerError { listener_id, error });
                        }
                    };
                    return Poll::Ready(TransportEvent::Incoming {
                        listener_id,
                        upgrade: ready(Ok(stream.compat())),
                        local_addr: ip_to_multiaddr(local_addr),
                        send_back_addr: ip_to_multiaddr(remote_addr),
                    });
                }
                Poll::Ready(Err(error)) => {
                    if matches!(
                        error.kind(),
                        io::ErrorKind::Interrupted
                            | io::ErrorKind::WouldBlock
                            | io::ErrorKind::ConnectionReset
                    ) {
                        return Poll::Ready(TransportEvent::ListenerError { listener_id, error });
                    }
                    self.listeners.swap_remove(index);
                    return Poll::Ready(TransportEvent::ListenerClosed {
                        listener_id,
                        reason: Err(error),
                    });
                }
                Poll::Pending => {
                    index += 1;
                }
            }
        }
        Poll::Pending
    }
}

fn upgrade_transport<T>(
    transport: T,
    key: &Keypair,
) -> Result<Boxed<(PeerId, StreamMuxerBox)>, crate::Error>
where
    T: Transport + Send + Unpin + 'static,
    T::Output: AsyncRead + AsyncWrite + Send + Unpin + 'static,
    T::Error: Send + Sync + 'static,
    T::Dial: Send + 'static,
    T::ListenerUpgrade: Send + 'static,
{
    Ok(transport
        .upgrade(Version::V1Lazy)
        .authenticate(noise::Config::new(key)?)
        .multiplex(yamux::Config::default())
        .map(|(peer, muxer), _| (peer, StreamMuxerBox::new(muxer)))
        .boxed())
}

pub(super) fn build_transport(key: &Keypair) -> Result<Boxed<(PeerId, StreamMuxerBox)>, crate::Error> {
    let ws = upgrade_transport(libp2p_websocket::Config::new(IosTcpTransport::new()), key)?;
    let tcp = upgrade_transport(IosTcpTransport::new(), key)?;
    Ok(ws
        .or_transport(tcp)
        .map(|either, _| either.into_inner())
        .boxed())
}
