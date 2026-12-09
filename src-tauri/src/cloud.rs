use crate::{domain::Data, platform, publish, snapshot, Shared};
use reqwest::blocking::Client;
use serde_json::{json, Value};
use std::time::Duration;
use tauri::Manager;

pub struct Session {
    pub base: String,
    pub user: Value,
    token: String,
    client: Client,
}
impl Session {
    fn new(base: &str) -> Result<Self, String> {
        let url = reqwest::Url::parse(base.trim()).map_err(|_| "服务器地址无效")?;
        let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
        if (url.scheme() != "https" && !(local && url.scheme() == "http"))
            || !url.username().is_empty()
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
            || url.path() != "/"
        {
            return Err("请输入 HTTPS 服务器根地址；本机开发允许 HTTP localhost".into());
        }
        let client = Client::builder()
            .timeout(Duration::from_secs(25))
            .connect_timeout(Duration::from_secs(8))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|e| e.to_string())?;
        Ok(Self {
            base: url.as_str().trim_end_matches('/').to_string(),
            user: Value::Null,
            token: String::new(),
            client,
        })
    }
    pub fn request(&self, method: &str, path: &str, body: Option<&Value>) -> Result<Value, String> {
        let mut r = self
            .client
            .request(
                method.parse().map_err(|_| "请求方法无效")?,
                format!("{}{path}", self.base),
            )
            .header("X-Qingyin-Request", "1");
        if !self.token.is_empty() {
            r = r.bearer_auth(&self.token);
        }
        if let Some(v) = body {
            r = r.json(v);
        }
        let res = r
            .send()
            .map_err(|_| "服务器连接失败，操作结果可能尚未确认，请刷新核对后重试")?;
        let status = res.status();
        let v: Value = res.json().map_err(|_| "服务器返回无效，请刷新核对后重试")?;
        if !status.is_success() {
            return Err(v["error"].as_str().unwrap_or("服务器请求失败").to_string());
        }
        Ok(v)
    }
    pub fn load(&self) -> Result<Data, String> {
        let mut d: Data = serde_json::from_value(self.request("GET", "/api/state", None)?)
            .map_err(|e| e.to_string())?;
        d.validate()?;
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

pub fn action(app: &tauri::AppHandle, action: &str, value: Value) -> Result<Value, String> {
    let shared = app.state::<Shared>();
    let mut s = shared.lock().unwrap();
    let result = match action {
        "login" | "register" => {
            if s.session.is_some() {
                return Err("请先退出当前账户".into());
            }
            let mut session = Session::new(value["server"].as_str().unwrap_or(""))?;
            let credentials = json!({"email":value["email"],"password":value["password"],"nickname":value["nickname"].as_str().unwrap_or(""),"code":value["code"].as_str().unwrap_or("")});
            let auth =
                session.request("POST", &format!("/api/auth/{action}"), Some(&credentials))?;
            session.token = auth["token"].as_str().ok_or("会话无效")?.to_string();
            session.user = auth["user"].clone();
            let data = session.load()?;
            s.local_data = Some(s.store.data.clone());
            s.store.data = data;
            s.session = Some(session);
            let m = s.store.data.settings.interval;
            s.clock.reset(m);
            snapshot(&s)
        }
        "send_code" | "reset_password" => {
            let session = Session::new(value["server"].as_str().unwrap_or(""))?;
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
            // 网络不可用时也允许回到本地，远端会话最多七天后失效。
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
                s.store.data = session.load()?;
            }
            snapshot(&s)
        }
        "leaderboard" => {
            let session = s.session.as_ref().ok_or("请先登录")?;
            let period = value["period"].as_str().unwrap_or("day");
            if !["day", "week", "month", "year"].contains(&period) {
                return Err("周期无效".into());
            }
            let page = value["page"].as_u64().unwrap_or(1);
            session.request(
                "GET",
                &format!("/api/leaderboard?period={period}&page={page}"),
                None,
            )?
        }
        "migrate_local" => {
            let session = s.session.as_ref().ok_or("请先登录")?;
            let local = s.local_data.as_ref().ok_or("本地数据不可用")?;
            let v = serde_json::to_value(local).map_err(|e| e.to_string())?;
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
    if matches!(action, "login" | "register" | "logout" | "migrate_local") {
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
}
