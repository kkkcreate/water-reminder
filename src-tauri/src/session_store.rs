use serde::{Deserialize, Serialize};
use std::{fs, io::ErrorKind, path::Path, ptr};
use windows_sys::Win32::{Foundation::LocalFree, Security::Cryptography::*};

#[derive(Serialize, Deserialize)]
pub struct SavedSession {
    pub server: String,
    pub token: String,
    pub expires_at: i64,
}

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

pub fn load(file: &Path) -> Result<Option<SavedSession>, String> {
    let encrypted = match fs::read(file) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("无法读取免登录凭据，请检查数据目录权限".into()),
    };
    let mut plain = crypt(&encrypted, false)?;
    let parsed = serde_json::from_slice::<SavedSession>(&plain);
    plain.fill(0);
    parsed
        .map(Some)
        .map_err(|_| "免登录凭据损坏，请重新登录".into())
}

pub fn clear(file: &Path) -> Result<(), String> {
    match fs::remove_file(file) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
        Err(_) => Err("无法清除免登录凭据，请检查数据目录权限后重试".into()),
    }
}

#[cfg(test)]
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
