fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("ios") {
        println!("cargo::rerun-if-changed=src/bonjour.c");
        // <dns_sd.h> symbols come from libSystem on iOS (no standalone libdns_sd exists).
        cc::Build::new()
            .file("src/bonjour.c")
            .compile("cove_bonjour");
    }
}
