use crate::{domain::Data, platform, publish, session_store, snapshot, Shared, State};
use reqwest::blocking::Client;
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::Manager;

#[derive(Default)]
pub struct GithubPending(std::sync::Mutex<Option<GithubFlow>>);
struct GithubFlow {
    flow: String,
    secret: String,
    base: String,
    remember: bool,
    bind_user: Option<u64>,
    started: std::time::Instant,
}
#[cfg(target_os = "windows")]
fn open_browser(url: &str) -> Result<(), String> {
    let target: Vec<u16> = url.encode_utf16().chain(Some(0)).collect();
    let verb: Vec<u16> = "open".encode_utf16().chain(Some(0)).collect();
    let result = unsafe {
        windows_sys::Win32::UI::Shell::ShellExecuteW(
            std::ptr::null_mut(),
            verb.as_ptr(),
            target.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            1,
        )
    };
    if result as isize <= 32 {
        Err("无法打开默认浏览器，请检查系统设置".into())
    } else {
        Ok(())
    }
}
#[cfg(target_os = "macos")]
fn open_browser(url: &str) -> Result<(), String> {
    let status = std::process::Command::new("/usr/bin/open")
        .arg(url)
        .status()
        .map_err(|e| e.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err("无法打开默认浏览器".into())
    }
}
pub struct Session {
    pub base: String,
    pub user: Value,
    pub remembered: bool,
    token: String,
    client: Client,
}
impl Session {
    fn new(base: &str) -> Result<Self, String> {
        let _ = rustls::crypto::ring::default_provider().install_default();
        let base = crate::config::normalize_server_url(base)?;
        let mut builder = Client::builder()
            .timeout(Duration::from_secs(25))
            .connect_timeout(Duration::from_secs(8))
            .redirect(reqwest::redirect::Policy::none());
        // 本机开发和 SSH 转发直接连接，公网服务遵循系统代理设置。
        let url = reqwest::Url::parse(&base).map_err(|_| "服务器地址无效")?;
        if matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]")) {
            builder = builder.no_proxy();
        }
        let client = builder.build().map_err(|e| e.to_string())?;
        Ok(Self {
            base,
            user: Value::Null,
            remembered: false,
            token: String::new(),
            client,
        })
    }
    pub fn request(&self, method: &str, path: &str, body: Option<&Value>) -> Result<Value, String> {
        self.request_checked(method, path, body)
            .map_err(|e| e.message())
    }
    fn request_checked(
        &self,
        method: &str,
        path: &str,
        body: Option<&Value>,
    ) -> Result<Value, RequestError> {
        let mut r = self
            .client
            .request(
                method
                    .parse()
                    .map_err(|_| RequestError::Other("请求方法无效".into()))?,
                format!("{}{path}", self.base),
            )
            .header("X-Qingyin-Request", "1");
        if !self.token.is_empty() {
            r = r.bearer_auth(&self.token);
        }
        if let Some(v) = body {
            r = r.json(v);
        }
        let res = r.send().map_err(|_| {
            RequestError::Other("服务器连接失败，操作结果可能尚未确认，请刷新核对后重试".into())
        })?;
        let status = res.status();
        if status == reqwest::StatusCode::UNAUTHORIZED {
            return Err(RequestError::Unauthorized);
        }
        let v: Value = res
            .json()
            .map_err(|_| RequestError::Other("服务器返回无效，请刷新核对后重试".into()))?;
        if !status.is_success() {
            return Err(RequestError::Other(
                v["error"].as_str().unwrap_or("服务器请求失败").to_string(),
            ));
        }
        Ok(v)
    }
    pub fn load(&self) -> Result<Data, String> {
        self.load_checked().map_err(|e| e.message())
    }
    fn load_checked(&self) -> Result<Data, RequestError> {
        let mut d: Data =
            serde_json::from_value(self.request_checked("GET", "/api/state", None)?)
                .map_err(|_| RequestError::Other("云端记录格式无效，请稍后重试".into()))?;
        d.validate().map_err(RequestError::Other)?;
        d.settings.auto_start = platform::is_autostart();
        Ok(d)
    }
    pub fn save(&self, d: &Data) -> Result<Data, String> {
        let mut v = serde_json::to_value(d).map_err(|e| e.to_string())?;
        v["settings"]["autoStart"] = json!(false);
        let mut saved: Data =
            serde_json::from_value(self.request("PUT", "/api/state", Some(&v))?)
                .map_err(|e| e.to_string())?;
        saved.settings.auto_start = d.settings.auto_start;
        Ok(saved)
    }
}

enum RequestError {
    Unauthorized,
    Other(String),
}
impl RequestError {
    fn message(self) -> String {
        match self {
            Self::Unauthorized => "登录已失效或邮箱密码不正确，请重新登录".into(),
            Self::Other(message) => message,
        }
    }
}

fn restore_session(
    file: &std::path::Path,
    base: &str,
) -> Result<Option<(Session, Data)>, (String, bool)> {
    let saved = match session_store::load(file) {
        Ok(Some(saved)) => saved,
        Ok(None) => return Ok(None),
        // 钥匙串锁定或暂时无权读取时保留凭据，允许用户稍后重试。
        Err(session_store::ReadError::Unavailable(error)) => return Err((error, true)),
        Err(session_store::ReadError::Invalid(error)) => {
            session_store::clear(file).map_err(|e| (e, false))?;
            return Err((error, false));
        }
    };
    if saved.server != base
        || saved.expires_at <= chrono::Utc::now().timestamp()
        || saved.token.len() != 64
    {
        session_store::clear(file).map_err(|e| (e, false))?;
        return Err(("免登录已到期或服务器配置已更改，请重新登录".into(), false));
    }
    let mut session = Session::new(base).map_err(|e| (e, false))?;
    session.token = saved.token;
    session.remembered = true;
    // 只向原服务器发送保存的令牌，并重新验证身份及读取数据。
    let loaded = session
        .request_checked("GET", "/api/me", None)
        .and_then(|user| {
            session.user = user;
            session.load_checked()
        });
    match loaded {
        Ok(data) => Ok(Some((session, data))),
        Err(RequestError::Unauthorized) => {
            session_store::clear(file).map_err(|e| (e, false))?;
            Err(("登录已失效，请重新登录".into(), false))
        }
        Err(RequestError::Other(_)) => Err((
            "暂时无法恢复云端登录，免登录凭据已保留。当前为本地模式，可稍后重新连接。".into(),
            true,
        )),
    }
}

pub fn restore_once(s: &mut State) {
    if s.restore_checked || s.session.is_some() {
        return;
    }
    s.restore_checked = true;
    let file = s.store.file.with_file_name("session.bin");
    let result = crate::config::server_url(&s.store.file.with_file_name("client-config.json"))
        .map_err(|e| (e, false))
        .and_then(|base| restore_session(&file, &base));
    match result {
        Ok(Some((session, data))) => {
            s.local_data = Some(s.store.data.clone());
            s.store.data = data;
            s.session = Some(session);
            s.auth_notice.clear();
            s.auth_retry = false;
            s.clock.reset(s.store.data.settings.interval);
        }
        Ok(None) => {
            s.auth_notice.clear();
            s.auth_retry = false;
        }
        Err((message, retry)) => {
            s.auth_notice = message;
            s.auth_retry = retry;
        }
    }
}

fn adopt_session(
    s: &mut State,
    mut session: Session,
    auth: Value,
    remember: bool,
) -> Result<Value, String> {
    session.token = auth["token"].as_str().ok_or("会话无效")?.to_string();
    session.user = auth["user"].clone();
    let data = session.load()?;
    let file = s.store.file.with_file_name("session.bin");
    let saved = if remember {
        (|| {
            if auth["remembered"].as_bool() != Some(true) {
                return Err("服务器尚不支持 30 天免登录，请先更新服务端".into());
            }
            let expiry = chrono::DateTime::parse_from_rfc3339(
                auth["expiresAt"].as_str().ok_or("登录有效期缺失")?,
            )
            .map_err(|_| "登录有效期无效")?
            .timestamp();
            session_store::save(
                &file,
                &session_store::SavedSession {
                    server: session.base.clone(),
                    token: session.token.clone(),
                    expires_at: expiry,
                },
            )
        })()
    } else {
        session_store::clear(&file)
    };
    if let Err(error) = saved {
        let _ = session.request("POST", "/api/auth/logout", Some(&json!({})));
        return Err(error);
    }
    session.remembered = remember;
    s.local_data = Some(s.store.data.clone());
    s.store.data = data;
    s.session = Some(session);
    s.restore_checked = true;
    s.auth_notice.clear();
    s.auth_retry = false;
    let m = s.store.data.settings.interval;
    s.clock.reset(m);
    Ok(snapshot(s))
}

#[derive(Default)]
pub struct RankingSession(Mutex<Option<Arc<Session>>>);

impl RankingSession {
    fn get(&self, base: &str) -> Result<Arc<Session>, String> {
        let mut cached = self.0.lock().unwrap();
        if let Some(session) = cached.as_ref().filter(|s| s.base == base) {
            return Ok(Arc::clone(session));
        }
        let session = Arc::new(Session::new(base)?);
        *cached = Some(Arc::clone(&session));
        Ok(session)
    }
}

pub fn action(app: &tauri::AppHandle, action: &str, value: Value) -> Result<Value, String> {
    let shared = app.state::<Shared>();
    let mut s = shared.lock().unwrap();
    let result = match action {
        "providers" => {
            let base =
                crate::config::server_url(&s.store.file.with_file_name("client-config.json"))?;
            Session::new(&base)?.request("GET", "/api/auth/providers", None)?
        }
        "github_start" => {
            let base =
                crate::config::server_url(&s.store.file.with_file_name("client-config.json"))?;
            if !base.starts_with("https://") {
                return Err("GitHub 登录需要 HTTPS 连接".into());
            }
            let bind = value["bind"].as_bool().unwrap_or(false);
            if !bind && s.session.is_some() {
                return Err("请先退出当前账户".into());
            }
            let guest = Session::new(&base)?;
            let session = if bind {
                s.session.as_ref().ok_or("请先登录")?
            } else {
                &guest
            };
            let secret = format!(
                "{}{}",
                uuid::Uuid::new_v4().simple(),
                uuid::Uuid::new_v4().simple()
            );
            let remember = value["rememberMe"].as_bool().unwrap_or(true);
            let result = session.request(
                "POST",
                "/api/auth/github/start",
                Some(&json!({"desktop":true,"secret":secret,"rememberMe":remember,"bind":bind,"verify":value["verify"].as_bool().unwrap_or(false)})),
            )?;
            let flow = result["flow"].as_str().ok_or("登录请求无效")?;
            let url = result["url"].as_str().ok_or("登录地址无效")?;
            if flow.len() != 64
                || !flow.bytes().all(|c| c.is_ascii_hexdigit())
                || url != format!("{base}/api/auth/github/launch?flow={flow}")
            {
                return Err("登录地址无效".into());
            }
            open_browser(url)?;
            *app.state::<GithubPending>().0.lock().unwrap() = Some(GithubFlow {
                flow: flow.into(),
                secret,
                base,
                remember,
                bind_user: if bind {
                    s.session.as_ref().unwrap().user["id"].as_u64()
                } else {
                    None
                },
                started: std::time::Instant::now(),
            });
            json!({"pending":true})
        }
        "github_cancel" => {
            *app.state::<GithubPending>().0.lock().unwrap() = None;
            json!({"ok":true})
        }
        "github_finish" => {
            let pending = app.state::<GithubPending>();
            let mut guard = pending.0.lock().unwrap();
            let flow = guard.as_ref().ok_or("请重新发起 GitHub 登录")?;
            let base =
                crate::config::server_url(&s.store.file.with_file_name("client-config.json"))?;
            if flow.base != base || flow.started.elapsed() > Duration::from_secs(600) {
                *guard = None;
                return Err("登录已过期，请重试".into());
            }
            if flow.bind_user
                != s.session
                    .as_ref()
                    .and_then(|session| session.user["id"].as_u64())
            {
                *guard = None;
                return Err("账户已变更，请重新发起授权".into());
            }
            let session = Session::new(&flow.base)?;
            let auth = session.request(
                "POST",
                "/api/auth/github/finish",
                Some(&json!({"flow":flow.flow,"secret":flow.secret})),
            )?;
            if auth["pending"] == true {
                return Ok(auth);
            }
            let remember = flow.remember;
            let binding = flow.bind_user.is_some();
            *guard = None;
            if binding {
                if auth["verified"] == true {
                    return Ok(auth);
                }
                if auth["linked"] != true {
                    return Err("GitHub 绑定未完成".into());
                }
                let session = s.session.as_mut().ok_or("请先登录")?;
                session.user = session.request("GET", "/api/me", None)?;
                snapshot(&s)
            } else {
                adopt_session(&mut s, session, auth, remember)?
            }
        }

        "login" | "register" => {
            if s.session.is_some() {
                return Err("请先退出当前账户".into());
            }
            let base =
                crate::config::server_url(&s.store.file.with_file_name("client-config.json"))?;
            let session = Session::new(&base)?;
            let remember = action == "login" && value["rememberMe"].as_bool().unwrap_or(false);
            if remember
                && session.request("GET", "/api/health", None)?["rememberLoginDays"].as_u64()
                    != Some(30)
            {
                return Err("请先更新服务器以支持 30 天免登录，或取消勾选后登录".into());
            }
            let mut credentials = json!({"email":value["email"],"password":value["password"],"username":value["username"].as_str().unwrap_or(""),"nickname":value["nickname"].as_str().unwrap_or(""),"code":value["code"].as_str().unwrap_or("")});
            if remember {
                credentials["rememberMe"] = json!(true);
            }
            let auth =
                session.request("POST", &format!("/api/auth/{action}"), Some(&credentials))?;
            adopt_session(&mut s, session, auth, remember)?
        }
        "send_code" | "reset_password" => {
            let base =
                crate::config::server_url(&s.store.file.with_file_name("client-config.json"))?;
            let session = Session::new(&base)?;
            let (path, body) = if action == "send_code" {
                (
                    "/api/auth/email-code",
                    json!({"email":value["email"],"purpose":value["purpose"]}),
                )
            } else {
                (
                    "/api/auth/reset-password",
                    json!({"email":value["email"],"password":value["password"],"code":value["code"]}),
                )
            };
            session.request("POST", path, Some(&body))?
        }
        "logout" => {
            session_store::clear(&s.store.file.with_file_name("session.bin"))?;
            s.restore_checked = true;
            s.auth_notice.clear();
            s.auth_retry = false;
            // 网络不可用时也清除本机凭据，远端会话按服务端有效期失效。
            if let Some(session) = &s.session {
                let _ = session.request("POST", "/api/auth/logout", Some(&json!({})));
            }
            if let Some(mut local) = s.local_data.take() {
                local.settings.auto_start = platform::is_autostart();
                s.store.data = local;
            }
            s.session = None;
            let m = s.store.data.settings.interval;
            s.clock.reset(m);
            snapshot(&s)
        }
        "refresh" => {
            if let Some(session) = &s.session {
                match session.load_checked() {
                    Ok(data) => s.store.data = data,
                    Err(RequestError::Unauthorized) => {
                        session_store::clear(&s.store.file.with_file_name("session.bin"))?;
                        if let Some(local) = s.local_data.take() {
                            s.store.data = local;
                        }
                        s.session = None;
                        s.auth_notice = "登录已失效，请重新登录".into();
                        s.auth_retry = false;
                        let interval = s.store.data.settings.interval;
                        s.clock.reset(interval);
                    }
                    Err(error) => return Err(error.message()),
                }
            }
            snapshot(&s)
        }
        "restore" => {
            if s.session.is_none() {
                s.restore_checked = false;
                restore_once(&mut s);
            }
            snapshot(&s)
        }
        "leaderboard" => {
            // 排行榜只读，复用匿名连接，等待网络时不占用记账锁，也无需广播全量状态。
            let config = s.store.file.with_file_name("client-config.json");
            drop(s);
            let period = value["period"].as_str().unwrap_or("day");
            if !["day", "week", "month", "year"].contains(&period) {
                return Err("周期无效".into());
            }
            let page = value["page"].as_u64().unwrap_or(1);
            let base = crate::config::server_url(&config)?;
            let session = app.state::<RankingSession>().get(&base)?;
            return session.request(
                "GET",
                &format!("/api/leaderboard?period={period}&page={page}"),
                None,
            );
        }
        "avatar" => {
            let session = s.session.as_mut().ok_or("请先登录")?;
            session.user = session.request("PUT", "/api/me/avatar", Some(&value))?;
            snapshot(&s)
        }
        "account_code" | "account_verify" => {
            let session = s.session.as_ref().ok_or("请先登录")?;
            let path = if action == "account_code" {
                "/api/me/email-code"
            } else {
                "/api/me/verify"
            };
            session.request("POST", path, Some(&value))?
        }
        "account_action" => {
            let session = s.session.as_mut().ok_or("请先登录")?;
            let result = session.request("POST", "/api/me/account", Some(&value))?;
            if result["deleted"] == true {
                s.session = None;
                s.local_data = None;
                s.store.data = Data::fresh();
                s.auth_notice.clear();
                s.auth_retry = false;
                s.restore_checked = true;
                session_store::clear(&s.store.file.with_file_name("session.bin"))?;
                s.store.save(&s.store.data)?;
                // 再次保存空数据，使应用自动备份中也不保留注销前记录。
                s.store.save(&s.store.data)?;
                *app.state::<GithubPending>().0.lock().unwrap() = None;
                let interval = s.store.data.settings.interval;
                s.clock.reset(interval);
            } else {
                session.user = result;
            }
            snapshot(&s)
        }
        "migration_preview" => {
            let session = s.session.as_ref().ok_or("请先登录")?;
            s.store.data = session.load()?;
            snapshot(&s)
        }
        "migrate_local" => {
            let session = s.session.as_ref().ok_or("请先登录")?;
            let current = session.load()?;
            let mut local = s.local_data.as_ref().ok_or("本地数据不可用")?.clone();
            local.records = local.pending_records(&current);
            let v = serde_json::to_value(&local).map_err(|e| e.to_string())?;
            let reply = session.request("POST", "/api/migrations/local", Some(&v))?;
            let mut d: Data =
                serde_json::from_value(reply["data"].clone()).map_err(|e| e.to_string())?;
            d.settings.auto_start = platform::is_autostart();
            s.store.data = d;
            reply
        }
        _ => return Err("未知账户操作".into()),
    };
    drop(s);
    if matches!(
        action,
        "login" | "register" | "logout" | "migrate_local" | "restore" | "account_action"
    ) {
        crate::close(app);
    }
    publish(app);
    Ok(result)
}

#[tauri::command]
pub async fn cloud_action(
    app: tauri::AppHandle,
    action: String,
    value: Value,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || self::action(&app, &action, value))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        domain::{today, Clock, Store},
        State,
    };
    use std::io::{Read, Write};
    use std::net::TcpListener;

    fn server(responses: Vec<(u16, Value)>) -> (String, std::thread::JoinHandle<Vec<Value>>) {
        server_with_token(responses, None)
    }
    fn server_with_token(
        responses: Vec<(u16, Value)>,
        expected_token: Option<String>,
    ) -> (String, std::thread::JoinHandle<Vec<Value>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let thread = std::thread::spawn(move || {
            let mut bodies = vec![];
            for (status, value) in responses {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let mut buf = vec![];
                let mut byte = [0u8; 1];
                while !buf.ends_with(b"\r\n\r\n") {
                    stream.read_exact(&mut byte).unwrap();
                    buf.push(byte[0]);
                }
                let header = String::from_utf8(buf).unwrap();
                if let Some(token) = &expected_token {
                    assert!(header
                        .to_lowercase()
                        .contains(&format!("authorization: bearer {token}")));
                }
                let len = header
                    .lines()
                    .find_map(|line| {
                        line.to_lowercase()
                            .strip_prefix("content-length: ")
                            .and_then(|s| s.parse::<usize>().ok())
                    })
                    .unwrap_or(0);
                let mut body = vec![0; len];
                stream.read_exact(&mut body).unwrap();
                bodies.push(if body.is_empty() {
                    Value::Null
                } else {
                    serde_json::from_slice(&body).unwrap()
                });
                let body = value.to_string();
                write!(stream,"HTTP/1.1 {status} OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",body.len(),body).unwrap();
            }
            bodies
        });
        (base, thread)
    }

    #[test]
    fn rankings_reuse_only_the_same_servers_anonymous_session() {
        let cache = RankingSession::default();
        let first = cache.get("http://127.0.0.1:8080").unwrap();
        assert!(first.token.is_empty());
        assert!(Arc::ptr_eq(&first, &cache.get(&first.base).unwrap()));
        let other = cache.get("http://127.0.0.1:8081").unwrap();
        assert!(!Arc::ptr_eq(&first, &other));
        assert_eq!(other.base, "http://127.0.0.1:8081");
    }

    #[test]
    fn floating_records_use_latest_server_state_and_never_fall_back_to_local() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let mut store = Store::load(dir.clone()).unwrap();
        let mut local = store.data.clone();
        local.add(100, today()).unwrap();
        store.commit(local.clone()).unwrap();
        let mut remote = Data::fresh();
        remote.add(450, today()).unwrap();
        remote.revision = 8;
        let mut saved = remote.clone();
        saved.add(275, today()).unwrap();
        saved.revision = 9;
        let (base, thread) = server(vec![
            (200, serde_json::to_value(&remote).unwrap()),
            (200, serde_json::to_value(&saved).unwrap()),
            (500, json!({"error":"服务暂不可用"})),
        ]);
        let mut session = Session::new(&base).unwrap();
        session.user = json!({"id":7});
        let clock = Clock::new(&store.data.settings);
        let mut state = State {
            store,
            clock,
            display: String::new(),
            session: Some(session),
            local_data: Some(local.clone()),
            restore_checked: true,
            auth_notice: String::new(),
            auth_retry: false,
        };
        assert!(state.record_water(275, today(), Some(Some(8))).is_err());
        state.record_water(275, today(), Some(Some(7))).unwrap();
        assert_eq!(state.store.data.total(&today()), 725);
        assert_eq!(state.store.data.revision, 9);
        assert_eq!(Store::load(dir.clone()).unwrap().data.total(&today()), 100);
        assert!(state.record_water(275, today(), Some(Some(7))).is_err());
        assert_eq!(state.store.data.total(&today()), 725);
        assert_eq!(Store::load(dir.clone()).unwrap().data.total(&today()), 100);
        let bodies = thread.join().unwrap();
        assert!(bodies[0].is_null());
        let written: Data = serde_json::from_value(bodies[1].clone()).unwrap();
        assert_eq!(written.revision, 8);
        assert_eq!(written.total(&today()), 725);
        assert_eq!(written.records.len(), 2);
        state.session = None;
        state.store.data = local;
        state.record_water(275, today(), Some(None)).unwrap();
        assert_eq!(Store::load(dir.clone()).unwrap().data.total(&today()), 375);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn local_record_management_is_isolated_and_persistent() {
        use crate::local_records::Operation;
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let mut store = Store::load(dir.clone()).unwrap();
        let mut local = store.data.clone();
        local.add(450, today()).unwrap();
        let mut account = local.clone();
        account.add(700, today()).unwrap();
        local.add(300, today()).unwrap();
        local.settings.goal = 2300;
        local.goals.insert(today(), 2300);
        store.commit(local.clone()).unwrap();
        store.data = account;
        let mut state = State {
            clock: Clock::new(&store.data.settings),
            store,
            display: "test".into(),
            session: Some(Session::new("http://127.0.0.1:1").unwrap()),
            local_data: Some(local.clone()),
            restore_checked: true,
            auth_notice: String::new(),
            auth_retry: false,
        };
        let list = state.manage_local_records(Operation::List).unwrap();
        assert_eq!(list["records"].as_array().unwrap().len(), 2);
        assert_eq!(snapshot(&state)["localRecords"], 1);
        assert_eq!(snapshot(&state)["localRecordCount"], 2);
        let remove = || Operation::Remove {
            id: local.records[0].id.clone(),
            revision: 0,
        };
        let path = state.store.file.clone();
        state.store.file = dir.join("missing/water-data.json");
        assert!(state.manage_local_records(remove()).is_err());
        state.store.file = path;
        assert_eq!(state.local_data.as_ref().unwrap().total(&today()), 750);
        state.manage_local_records(remove()).unwrap();
        assert_eq!(Store::load(dir.clone()).unwrap().data.total(&today()), 300);
        assert!(state
            .manage_local_records(Operation::Clear {
                count: 1,
                revision: 0
            })
            .is_err());
        assert!(state
            .manage_local_records(Operation::Clear {
                count: 2,
                revision: 1
            })
            .is_err());
        state
            .manage_local_records(Operation::Clear {
                count: 1,
                revision: 1,
            })
            .unwrap();
        assert_eq!(snapshot(&state)["localRecords"], 0);
        assert_eq!(state.store.data.total(&today()), 1150);
        assert!(state.local_data.as_ref().unwrap().records.is_empty());
        state.local_data = None;
        assert!(state.manage_local_records(Operation::List).is_err());
        let saved = Store::load(dir.clone()).unwrap().data;
        assert!(saved.records.is_empty());
        assert_eq!(saved.settings.goal, 2300);
        assert_eq!(saved.goal(&today()), 2300);
        let backup: Data =
            serde_json::from_slice(&std::fs::read(dir.join("water-data.json.bak")).unwrap())
                .unwrap();
        assert!(backup.records.is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn account_saves_do_not_overwrite_local_data() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let mut store = Store::load(dir.clone()).unwrap();
        let mut local = store.data.clone();
        local.add(450, today()).unwrap();
        store.commit(local.clone()).unwrap();
        let mut cloud = Data::fresh();
        cloud.add(500, today()).unwrap();
        cloud.revision = 1;
        let (base, thread) = server(vec![
            (200, serde_json::to_value(&cloud).unwrap()),
            (409, json!({"error":"数据冲突"})),
            (200, serde_json::to_value(&cloud).unwrap()),
        ]);
        let session = Session::new(&base).unwrap();
        let clock = Clock::new(&store.data.settings);
        let mut state = State {
            store,
            clock,
            display: "test".into(),
            session: Some(session),
            local_data: Some(local),
            restore_checked: true,
            auth_notice: String::new(),
            auth_retry: false,
        };
        let mut draft = cloud.clone();
        draft.revision = 0;
        state.commit(draft).unwrap();
        assert_eq!(state.store.data.total(&today()), 500);
        assert_eq!(Store::load(dir.clone()).unwrap().data.total(&today()), 450);
        let mut conflict = cloud;
        conflict.add(450, today()).unwrap();
        assert!(state.commit(conflict).is_err());
        assert_eq!(state.store.data.total(&today()), 500);
        let bodies = thread.join().unwrap();
        assert_eq!(bodies[0]["revision"], 0);
        assert_eq!(bodies[0]["settings"]["autoStart"], false);
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn reject_insecure_remote_servers() {
        assert!(Session::new("http://example.com").is_err());
        assert!(Session::new("https://example.com/api").is_err());
        assert!(Session::new("https://user:password@example.com").is_err());
        assert!(Session::new("https://example.com?token=secret").is_err());
    }

    #[test]
    #[ignore = "需要访问打包配置中的公网服务器，手动验证系统代理和 TLS"]
    fn configured_server_connectivity() {
        let missing =
            std::env::temp_dir().join(format!("qingyin-no-override-{}.json", uuid::Uuid::new_v4()));
        let base = crate::config::server_url(&missing).unwrap();
        let session = Session::new(&base).unwrap();
        let result = session.request("GET", "/api/health", None).unwrap();
        assert_eq!(result["ok"], true);
    }

    #[test]
    fn saved_session_restores_after_restart_without_touching_local_records() {
        let dir = std::env::temp_dir().join(format!("qingyin-restore-{}", uuid::Uuid::new_v4()));
        let mut store = Store::load(dir.clone()).unwrap();
        let mut local = store.data.clone();
        local.add(450, today()).unwrap();
        store.commit(local).unwrap();
        let mut remote = Data::fresh();
        remote.add(500, today()).unwrap();
        let token = "a".repeat(64);
        let (base, thread) = server_with_token(
            vec![
                (
                    200,
                    json!({"id":1,"nickname":"测试","email":"test@example.test"}),
                ),
                (200, serde_json::to_value(remote).unwrap()),
            ],
            Some(token.clone()),
        );
        std::fs::write(
            dir.join("client-config.json"),
            json!({"serverUrl":base}).to_string(),
        )
        .unwrap();
        session_store::save(
            &dir.join("session.bin"),
            &session_store::SavedSession {
                server: base.clone(),
                token,
                expires_at: chrono::Utc::now().timestamp() + 30 * 86400,
            },
        )
        .unwrap();
        // 新状态从磁盘加载，模拟退出进程后重新启动。
        let store = Store::load(dir.clone()).unwrap();
        let clock = Clock::new(&store.data.settings);
        let mut state = State {
            store,
            clock,
            display: "test".into(),
            session: None,
            local_data: None,
            restore_checked: false,
            auth_notice: String::new(),
            auth_retry: false,
        };
        restore_once(&mut state);
        assert!(state.session.as_ref().unwrap().remembered);
        assert_eq!(state.store.data.total(&today()), 500);
        assert_eq!(state.local_data.as_ref().unwrap().total(&today()), 450);
        assert_eq!(Store::load(dir.clone()).unwrap().data.total(&today()), 450);
        restore_once(&mut state);
        thread.join().unwrap();
        session_store::clear(&dir.join("session.bin")).unwrap();
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn transient_failure_keeps_session_but_revocation_clears_it() {
        let dir = std::env::temp_dir().join(format!("qingyin-retry-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("session.bin");
        let (base, thread) = server(vec![
            (503, json!({"error":"服务暂不可用"})),
            (401, json!({"error":"登录已失效"})),
        ]);
        session_store::save(
            &file,
            &session_store::SavedSession {
                server: base.clone(),
                token: "b".repeat(64),
                expires_at: chrono::Utc::now().timestamp() + 86400,
            },
        )
        .unwrap();
        assert!(matches!(restore_session(&file, &base), Err((_, true))));
        assert!(session_store::load(&file).unwrap().is_some());
        assert!(matches!(restore_session(&file, &base), Err((_, false))));
        assert!(session_store::load(&file).unwrap().is_none());
        thread.join().unwrap();
        session_store::clear(&dir.join("session.bin")).unwrap();
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn expired_changed_server_and_corrupt_credentials_require_login() {
        let dir = std::env::temp_dir().join(format!("qingyin-expiry-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("session.bin");
        for (saved_base, expiry) in [
            (
                "https://old.example.test",
                chrono::Utc::now().timestamp() + 86400,
            ),
            ("https://new.example.test", 0),
        ] {
            session_store::save(
                &file,
                &session_store::SavedSession {
                    server: saved_base.into(),
                    token: "c".repeat(64),
                    expires_at: expiry,
                },
            )
            .unwrap();
            assert!(matches!(
                restore_session(&file, "https://new.example.test"),
                Err((_, false))
            ));
            assert!(session_store::load(&file).unwrap().is_none());
        }
        #[cfg(target_os = "windows")]
        std::fs::write(&file, b"invalid").unwrap();
        #[cfg(target_os = "macos")]
        security_framework::passwords::set_generic_password(
            "com.qingyin.water.session",
            &file.to_string_lossy(),
            b"invalid",
        )
        .unwrap();
        assert!(matches!(
            restore_session(&file, "https://new.example.test"),
            Err((_, false))
        ));
        assert!(session_store::load(&file).unwrap().is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
