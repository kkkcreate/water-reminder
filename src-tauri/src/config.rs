use serde::Deserialize;
use std::{fs, io::ErrorKind, path::Path};

const BUNDLED_CONFIG: &str = include_str!("../../config/client.json");

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ClientConfig {
    server_url: String,
}

pub fn normalize_server_url(base: &str) -> Result<String, String> {
    let url = reqwest::Url::parse(base.trim()).map_err(|_| "服务器地址无效")?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if url.host_str().is_none()
        || (url.scheme() != "https" && !(local && url.scheme() == "http"))
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path() != "/"
    {
        return Err("请配置 HTTPS 服务器根地址；本机开发允许 HTTP localhost".into());
    }
    Ok(url.as_str().trim_end_matches('/').to_owned())
}

fn parse_config(text: &str) -> Result<String, String> {
    // 兼容 Windows 编辑器保存的 UTF-8 BOM。
    let config: ClientConfig = serde_json::from_str(text.trim_start_matches('\u{feff}'))
        .map_err(|_| "配置必须是包含 serverUrl 字段的 UTF-8 JSON 对象".to_string())?;
    normalize_server_url(&config.server_url)
}

pub fn server_url(override_file: &Path) -> Result<String, String> {
    match fs::read_to_string(override_file) {
        Ok(text) => parse_config(&text)
            .map_err(|e| format!("客户端配置 {} 无效：{e}", override_file.display())),
        Err(e) if e.kind() == ErrorKind::NotFound => {
            parse_config(BUNDLED_CONFIG).map_err(|e| format!("安装包中的服务器配置无效：{e}"))
        }
        Err(_) => Err(format!("无法读取客户端配置：{}", override_file.display())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundled_config_is_valid() {
        assert!(parse_config(BUNDLED_CONFIG)
            .unwrap()
            .starts_with("https://"));
    }

    #[test]
    fn override_takes_priority_and_invalid_override_does_not_fall_back() {
        let dir = std::env::temp_dir().join(format!("qingyin-config-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("client-config.json");
        assert_eq!(
            server_url(&file).unwrap(),
            parse_config(BUNDLED_CONFIG).unwrap()
        );
        fs::write(
            &file,
            "\u{feff}{\"serverUrl\":\"https://new.example.com/\"}",
        )
        .unwrap();
        assert_eq!(server_url(&file).unwrap(), "https://new.example.com");
        fs::write(&file, r#"{"serverUrl":"http://remote.example.com"}"#).unwrap();
        assert!(server_url(&file)
            .unwrap_err()
            .contains("client-config.json"));
        fs::write(&file, r#"{"serverURL":"https://new.example.com"}"#).unwrap();
        assert!(server_url(&file).is_err());
        fs::remove_file(&file).unwrap();
        assert_eq!(
            server_url(&file).unwrap(),
            parse_config(BUNDLED_CONFIG).unwrap()
        );
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn reject_unsafe_or_non_root_addresses() {
        for url in [
            "http://remote.example.com",
            "https://example.com/api",
            "https://user:password@example.com",
            "https://example.com?token=secret",
            "https://example.com#fragment",
            "file:///tmp/server",
            "",
        ] {
            assert!(normalize_server_url(url).is_err(), "{url}");
        }
        assert_eq!(
            normalize_server_url(" https://8.208.8.35/ ").unwrap(),
            "https://8.208.8.35"
        );
        assert!(normalize_server_url("http://localhost:8080").is_ok());
    }
}
