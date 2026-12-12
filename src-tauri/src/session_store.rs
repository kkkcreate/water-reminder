use serde::{Deserialize, Serialize};
use std::path::Path;
#[cfg(target_os = "windows")]
use std::{fs, io::ErrorKind, ptr};
#[cfg(target_os = "windows")]
use windows_sys::Win32::{Foundation::LocalFree, Security::Cryptography::*};

#[derive(Serialize, Deserialize)]
pub struct SavedSession {
    pub server: String,
    pub token: String,
    pub expires_at: i64,
}

#[derive(Debug)]
pub enum ReadError {
    Unavailable(String),
    Invalid(String),
}

#[cfg(target_os = "windows")]
fn crypt(bytes: &[u8], encrypt: bool) -> Result<Vec<u8>, String> {
    let input = CRYPT_INTEGER_BLOB {
        cbData: bytes.len().try_into().map_err(|_| "登录凭据过大")?,
        pbData: bytes.as_ptr() as *mut u8,
    };
    let mut output: CRYPT_INTEGER_BLOB = unsafe { std::mem::zeroed() };
    // 使用当前 Windows 用户的 DPAPI，不允许弹出系统交互窗口。
    let ok = unsafe {
        if encrypt {
            CryptProtectData(
                &input,
                ptr::null(),
                ptr::null(),
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &input,
                ptr::null_mut(),
                ptr::null(),
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        }
    };
    if ok == 0 {
        return Err("无法加密或解密登录凭据，请重新登录".into());
    }
    let result = unsafe {
        let bytes = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        for i in 0..output.cbData as usize {
            ptr::write_volatile(output.pbData.add(i), 0);
        }
        LocalFree(output.pbData as _);
        bytes
    };
    Ok(result)
}

#[cfg(target_os = "windows")]
pub fn save(file: &Path, session: &SavedSession) -> Result<(), String> {
    let mut plain = serde_json::to_vec(session).map_err(|_| "无法保存登录凭据")?;
    let encrypted = crypt(&plain, true);
    plain.fill(0);
    let encrypted = encrypted?;
    let temp = file.with_extension("tmp");
    fs::write(&temp, encrypted).map_err(|_| "无法保存免登录凭据，请检查数据目录权限")?;
    crate::platform::replace(&temp, file)
        .map_err(|_| "无法更新免登录凭据，请检查数据目录权限".into())
}

#[cfg(target_os = "windows")]
pub fn load(file: &Path) -> Result<Option<SavedSession>, ReadError> {
    let encrypted = match fs::read(file) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(_) => {
            return Err(ReadError::Unavailable(
                "无法读取免登录凭据，请检查数据目录权限".into(),
            ))
        }
    };
    let mut plain = crypt(&encrypted, false).map_err(ReadError::Invalid)?;
    let parsed = serde_json::from_slice::<SavedSession>(&plain);
    plain.fill(0);
    parsed
        .map(Some)
        .map_err(|_| ReadError::Invalid("免登录凭据损坏，请重新登录".into()))
}

#[cfg(target_os = "windows")]
pub fn clear(file: &Path) -> Result<(), String> {
    match fs::remove_file(file) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
        Err(_) => Err("无法清除免登录凭据，请检查数据目录权限后重试".into()),
    }
}

#[cfg(all(test, target_os = "windows"))]
mod tests {
    use super::*;
    #[test]
    fn encrypted_roundtrip_replacement_and_clear() {
        let dir = std::env::temp_dir().join(format!("qingyin-session-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("session.bin");
        let mut session = SavedSession {
            server: "https://example.test".into(),
            token: "a".repeat(64),
            expires_at: 123,
        };
        save(&file, &session).unwrap();
        let bytes = fs::read(&file).unwrap();
        assert!(!bytes.windows(64).any(|w| w == session.token.as_bytes()));
        assert_eq!(load(&file).unwrap().unwrap().token, session.token);
        session.token = "b".repeat(64);
        save(&file, &session).unwrap();
        assert_eq!(load(&file).unwrap().unwrap().token, session.token);
        fs::write(&file, b"corrupted").unwrap();
        assert!(load(&file).is_err());
        clear(&file).unwrap();
        clear(&file).unwrap();
        assert!(load(&file).unwrap().is_none());
        fs::remove_dir_all(dir).unwrap();
    }
}

#[cfg(target_os = "macos")]
const SERVICE: &str = "com.qingyin.water.session";

#[cfg(target_os = "macos")]
pub fn save(file: &Path, session: &SavedSession) -> Result<(), String> {
    let mut bytes = serde_json::to_vec(session).map_err(|e| e.to_string())?;
    let result = security_framework::passwords::set_generic_password(
        SERVICE,
        &file.to_string_lossy(),
        &bytes,
    );
    bytes.fill(0);
    result.map_err(|_| "无法保存登录凭据，请允许轻饮访问钥匙串".into())
}
#[cfg(target_os = "macos")]
pub fn load(file: &Path) -> Result<Option<SavedSession>, ReadError> {
    let mut bytes =
        match security_framework::passwords::get_generic_password(SERVICE, &file.to_string_lossy())
        {
            Ok(bytes) => bytes,
            Err(e) if e.code() == -25300 => return Ok(None),
            Err(_) => {
                return Err(ReadError::Unavailable(
                    "暂时无法读取登录凭据，请检查钥匙串权限后重新连接".into(),
                ))
            }
        };
    let result = serde_json::from_slice(&bytes)
        .map(Some)
        .map_err(|_| ReadError::Invalid("登录凭据损坏，请重新登录".into()));
    bytes.fill(0);
    result
}
#[cfg(target_os = "macos")]
pub fn clear(file: &Path) -> Result<(), String> {
    match security_framework::passwords::delete_generic_password(SERVICE, &file.to_string_lossy()) {
        Ok(()) => Ok(()),
        Err(e) if e.code() == -25300 => Ok(()),
        Err(_) => Err("无法清除登录凭据，请检查钥匙串权限".into()),
    }
}

#[cfg(all(test, target_os = "macos"))]
mod macos_tests {
    use super::*;

    #[test]
    fn keychain_session_replacement_and_clear() {
        // 使用唯一钥匙串账户，不读取或覆盖真实登录凭据。
        let file =
            std::env::temp_dir().join(format!("qingyin-keychain-test-{}", uuid::Uuid::new_v4()));
        struct Cleanup(std::path::PathBuf);
        impl Drop for Cleanup {
            fn drop(&mut self) {
                let _ = clear(&self.0);
            }
        }
        let _cleanup = Cleanup(file.clone());
        assert!(load(&file).unwrap().is_none());
        let mut session = SavedSession {
            server: "https://example.test".into(),
            token: "test-session-one".into(),
            expires_at: 123,
        };
        save(&file, &session).unwrap();
        assert!(!file.exists(), "凭据不应写入明文文件");
        assert_eq!(load(&file).unwrap().unwrap().token, session.token);
        session.token = "test-session-two".into();
        save(&file, &session).unwrap();
        assert_eq!(load(&file).unwrap().unwrap().token, session.token);
        clear(&file).unwrap();
        clear(&file).unwrap();
        assert!(load(&file).unwrap().is_none());
    }
}
