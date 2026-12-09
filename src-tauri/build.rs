fn main() {
    println!("cargo:rerun-if-changed=../config/client.json");
    tauri_build::build()
}
