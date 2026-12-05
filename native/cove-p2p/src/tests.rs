use super::*;

#[test]
fn binds_dial_addresses_to_the_expected_peer() {
    let target = libp2p::PeerId::random();
    let other = libp2p::PeerId::random();
    let transport = "/ip4/192.0.2.1/tcp/4001";
    let relay = format!("{transport}/p2p/{other}");
    assert_eq!(
        target_address(&relay, target, true).unwrap().to_string(),
        format!("{relay}/p2p-circuit/p2p/{target}")
    );
    assert!(target_address(&relay, target, false).is_err());
    assert!(target_address(transport, target, true).is_err());
    assert!(target_address(&format!("{relay}/p2p-circuit/p2p/{other}"), target, true).is_err());
}

#[tokio::test]
async fn shares_one_failed_dial_and_drops_cancelled_open_requests() {
    let (tx, mut requests) = mpsc::channel(OPEN_QUEUE_CAPACITY);
    let (first, first_result) = oneshot::channel();
    let (cancelled, cancelled_result) = oneshot::channel();
    let (second, second_result) = oneshot::channel();
    let (dial_started, started) = oneshot::channel();
    let (finish_dial, finished) = oneshot::channel();

    let dial = async {
        dial_started.send(()).unwrap();
        finished.await.unwrap();
        Err("dial failed".into())
    };
    let queue_requests = async {
        started.await.unwrap();
        tx.send(cancelled).await.unwrap();
        tx.send(second).await.unwrap();
        drop(cancelled_result);
        finish_dial.send(()).unwrap();
    };
    let ((waiting, result), ()) =
        tokio::join!(dial_batch(&mut requests, first, dial), queue_requests);
    let error = result.unwrap_err().to_string();
    assert!(requests.is_empty());
    assert_eq!(waiting.len(), 2);
    for reply in waiting {
        reply.send(Err(io::Error::other(error.clone()))).unwrap();
    }
    for reply in [first_result, second_result] {
        assert_eq!(reply.await.unwrap().unwrap_err().to_string(), "dial failed");
    }
}

#[tokio::test]
async fn ios_transport_filters_multiaddrs_correctly() {
    use libp2p::core::{
        Endpoint, Transport,
        transport::{DialOpts, PortUse, TransportError},
    };
    let mut transport = transport::IosTcpTransport::new();
    let opts = DialOpts {
        role: Endpoint::Dialer,
        port_use: PortUse::Reuse,
    };
    let peer = libp2p::PeerId::random();

    for unsupported in [
        "/ip4/127.0.0.1/tcp/4001/ws",
        "/dns4/relay.example.test/tcp/443/wss",
        &format!("/dns4/relay.example.test/tcp/443/wss/p2p/{peer}"),
        &format!("/ip4/127.0.0.1/tcp/4001/p2p/{peer}/p2p-circuit/p2p/{peer}"),
        "/ip4/127.0.0.1/udp/4001/quic-v1",
        "/ip4/127.0.0.1/tcp/4001/tls",
    ] {
        let addr: Multiaddr = unsupported.parse().unwrap();
        assert!(
            matches!(
                transport.dial(addr, opts),
                Err(TransportError::MultiaddrNotSupported(_))
            ),
            "expected MultiaddrNotSupported for {unsupported}"
        );
    }

    for supported in [
        "/ip4/127.0.0.1/tcp/4001".to_string(),
        "/ip6/::1/tcp/4001".to_string(),
        "/dns/example.test/tcp/4001".to_string(),
        "/dns4/example.test/tcp/4001".to_string(),
        "/dns6/example.test/tcp/4001".to_string(),
        format!("/ip4/127.0.0.1/tcp/4001/p2p/{peer}"),
        format!("/dns4/example.test/tcp/4001/p2p/{peer}"),
    ] {
        let addr: Multiaddr = supported.parse().unwrap();
        assert!(
            transport.dial(addr, opts).is_ok(),
            "expected dial future for {supported}"
        );
    }
}

#[tokio::test]
async fn ios_transport_listens_dials_and_closes_cleanly() {
    use futures::{AsyncReadExt, AsyncWriteExt};
    use libp2p::core::{
        Endpoint, Transport,
        transport::{DialOpts, ListenerId, PortUse, TransportEvent},
    };
    use std::pin::Pin;

    let mut listener = transport::IosTcpTransport::new();
    let id = ListenerId::next();
    listener
        .listen_on(id, "/ip4/127.0.0.1/tcp/0".parse().unwrap())
        .unwrap();

    let listen_addr = match futures::future::poll_fn(|cx| Pin::new(&mut listener).poll(cx)).await {
        TransportEvent::NewAddress {
            listener_id,
            listen_addr,
        } if listener_id == id => listen_addr,
        other => panic!("unexpected event: {other:?}"),
    };
    let port = listen_addr
        .iter()
        .find_map(|p| match p {
            Protocol::Tcp(port) => Some(port),
            _ => None,
        })
        .unwrap();

    let opts = DialOpts {
        role: Endpoint::Dialer,
        port_use: PortUse::Reuse,
    };
    for target in [
        listen_addr.clone(),
        format!("/dns4/localhost/tcp/{port}").parse().unwrap(),
    ] {
        let mut dialer = transport::IosTcpTransport::new();
        let dial_fut = dialer.dial(target, opts).unwrap();
        let accept_fut = async {
            loop {
                if let TransportEvent::Incoming { upgrade, .. } =
                    futures::future::poll_fn(|cx| Pin::new(&mut listener).poll(cx)).await
                {
                    break upgrade.await.unwrap();
                }
            }
        };
        let (client, server) = tokio::join!(dial_fut, accept_fut);
        let (mut client, mut server) = (client.unwrap(), server);
        client.write_all(b"ping").await.unwrap();
        client.flush().await.unwrap();
        let mut buf = [0u8; 4];
        server.read_exact(&mut buf).await.unwrap();
        assert_eq!(&buf, b"ping");
        server.write_all(b"pong").await.unwrap();
        server.flush().await.unwrap();
        client.read_exact(&mut buf).await.unwrap();
        assert_eq!(&buf, b"pong");
    }

    assert!(listener.remove_listener(id));
    assert!(!listener.remove_listener(id));
    match futures::future::poll_fn(|cx| Pin::new(&mut listener).poll(cx)).await {
        TransportEvent::ListenerClosed {
            listener_id,
            reason: Ok(()),
        } if listener_id == id => {}
        other => panic!("expected ListenerClosed, got {other:?}"),
    }
}

#[tokio::test]
async fn ios_swarm_transport_pipeline_connects_tcp_and_ws() {
    fn build_test_swarm() -> Swarm<crate::behaviour::Behaviour> {
        SwarmBuilder::with_new_identity()
            .with_tokio()
            .with_other_transport(transport::build_transport)
            .unwrap()
            .with_relay_client(noise::Config::new, yamux::Config::default)
            .unwrap()
            .with_behaviour(|key, relay| {
                Ok::<_, Error>(crate::behaviour::Behaviour {
                    #[cfg(not(target_os = "ios"))]
                    mdns: None.into(),
                    relay,
                    streams: streams::Streams::default(),
                    identify: identify::Behaviour::new(identify::Config::new(
                        "/cove/1".into(),
                        key.public(),
                    )),
                    dcutr: dcutr::Behaviour::new(key.public().to_peer_id()),
                })
            })
            .unwrap()
            .build()
    }

    let mut server = build_test_swarm();
    let server_peer = *server.local_peer_id();
    server
        .listen_on("/ip4/127.0.0.1/tcp/0".parse().unwrap())
        .unwrap();
    server
        .listen_on("/ip4/127.0.0.1/tcp/0/ws".parse().unwrap())
        .unwrap();

    let mut tcp_addr = None;
    let mut ws_addr = None;
    while tcp_addr.is_none() || ws_addr.is_none() {
        if let SwarmEvent::NewListenAddr { address, .. } = server.select_next_some().await {
            if address.iter().any(|p| matches!(p, Protocol::Ws(_))) {
                ws_addr = Some(address.with(Protocol::P2p(server_peer)));
            } else {
                tcp_addr = Some(address.with(Protocol::P2p(server_peer)));
            }
        }
    }

    for target in [tcp_addr.unwrap(), ws_addr.unwrap()] {
        let mut client = build_test_swarm();
        client.dial(target).unwrap();

        timeout(Duration::from_secs(5), async {
            let mut client_connected = false;
            let mut server_connected = false;
            while !client_connected || !server_connected {
                tokio::select! {
                    ev = client.select_next_some() => {
                        if let SwarmEvent::ConnectionEstablished { peer_id, .. } = ev
                            && peer_id == server_peer
                        {
                            client_connected = true;
                        }
                    }
                    ev = server.select_next_some() => {
                        if let SwarmEvent::ConnectionEstablished { peer_id, .. } = ev
                            && peer_id == *client.local_peer_id()
                        {
                            server_connected = true;
                        }
                    }
                }
            }
        })
        .await
        .unwrap();
    }
}

#[tokio::test]
async fn bridge_update_removes_finished_tunnel_and_errors() {
    let url = "http://127.0.0.1:65500/.cove-tunnel/0123456789abcdef0123456789abcdef/".to_owned();
    let peer = libp2p::PeerId::random();
    let (addresses, _rx) = watch::channel(Vec::new());
    let task = tokio::spawn(async {});
    while !task.is_finished() {
        tokio::task::yield_now().await;
    }

    bridge::TUNNELS.lock().unwrap().insert(
        url.clone(),
        Tunnel {
            base_url: url.clone(),
            peer,
            addresses,
            task,
        },
    );

    let payload = format!(r#"{{"peerId":"{peer}","direct":[],"relays":[]}}"#);
    let err = bridge::update(&url, &payload).unwrap_err();
    assert!(err.to_string().contains("stopped"));
    assert!(!bridge::TUNNELS.lock().unwrap().contains_key(&url));
}
