fn main() {
    println!("cargo:rerun-if-changed=../config/client.json");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=src/macos_monitor.m");
        cc::Build::new()
            .file("src/macos_monitor.m")
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .compile("qingyin_monitor");
        println!("cargo:rustc-link-lib=framework=Cocoa");
    }
    tauri_build::build()
}
