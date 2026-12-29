# Ghi âm họp live

Repo công khai, không commit key, token, accessCode, URL upload, .clasprc.json hoặc dữ liệu họp. Không làm sạch hay khử ồn audio. Đọc DRIVE RULES và PROJECT REGISTRY trong 05. AI System trước thao tác Drive.

## Hai lớp
- Laptop dùng PWA tĩnh trên GitHub Pages. Galaxy Tab S11 dùng Kotlin foreground service loại microphone để ghi và stream khi tắt màn hình, có thể dùng lại UI qua WebView. Web ở web/, Android ở android/.
- Live chấp nhận độ chính xác khoảng 80%. Client dùng key tạm một lần trong 120 giây, mở wss://stt-rt.soniox.com/transcribe-websocket với stt-rt-v6, language_hints ["vi","en"], enable_speaker_diarization true, PCM s16le 16 kHz mono. Song song ghi Opus 20 kbps.
- Bấm Dừng thì lưu toàn bộ audio vào Drive. Apps Script gửi Files API rồi POST /v1/transcriptions với stt-async-v6, cùng hints và diarization, context.terms từ CONTEXT_TERMS phân cách bằng dấu phẩy (mặc định TERMS ở Backend.js). Webhook GET/POST kiểm token từng buổi và đọc lại kết quả từ Soniox. Trigger 5 phút dự phòng. Ghi bản chuẩn cho TRỢ LÝ CUỘC HỌP trước khi xóa transcription và file Soniox.
- Dự toán live 0,12 USD/giờ, async 0,10 USD/giờ. Client dừng ở 300 phút cho cả stream và file. UrlFetchApp khoảng 50 MB/lần, backend yêu cầu dưới 49.000.000 byte để chừa multipart. 300 phút Opus 20 kbps khoảng 45 MB trước overhead, theo dõi kích thước thật và dừng sớm khi gần ngưỡng.

## Hợp đồng
Sau khi An cấp quyền mới triển khai Web App chạy dưới tài khoản chủ, access anyone. Đặt SONIOX_API_KEY và ACCESS_CODE dài ngẫu nhiên trong Script Properties. Chạy setupTriggers một lần để đặt CONTEXT_TERMS và lịch. Thư mục Soniox dùng SONIOX_FOLDER_ID, nếu trống tìm theo tên hoặc tạo dưới 04. Ung dung khi cần. Nếu trùng thư mục phải đặt ID.
Dùng fetch POST text/plain với JSON gồm action, accessCode và các trường sau. Kiểm tra ok và error trong JSON. Không log bí mật.
- getTempKey trả apiKey và expiresAt. CacheService giới hạn chung 20 lượt trong 10 phút.
- saveTranscript nhận title, startedAt (ISO kèm múi giờ), durationMs, tokens Soniox. Gửi bản live hoàn chỉnh một lần. Giữ sessionId trả về cho mọi bước sau.
- startAudioUpload nhận sessionId, ext (webm/ogg/m4a), size byte. Có thể tạo buổi từ title, startedAt nếu chưa lưu live. PUT trực tiếp vào uploadUrl, giữ id Drive trả về làm fileId. Nếu bị CORS, gọi lại với restart true rồi dùng uploadAudioChunk với sessionId, offset byte và base64 thô theo thứ tự 5 MiB, khúc cuối có thể ngắn. Drive giữ tạm và ghép trong phiên resumable. Dùng offset trả về.
- finalizeSession nhận sessionId và fileId (bỏ fileId nếu đã ghép qua backend). getSessionStatus nhận sessionId. listSessions trả sessions nhóm theo base, live/standard/audio là ID Drive. Nếu BUSY thì thử lại sau.
- Lưu metadata trong Script Properties để trigger tra cứu nhanh và tránh file phụ trên Drive. ScriptLock tuần tự hóa thao tác. Theo dõi hạn mức Properties khi nhiều buổi, chưa có cơ chế lưu trữ dài hạn metadata.
- Base là YYYYMMDD Tên cuộc họp theo Asia/Ho_Chi_Minh, giữ dấu và khoảng trắng, chỉ bỏ ký tự cấm. Trùng thêm " - 2", " - 3" trước hậu tố. Live thêm " - live.txt", chuẩn ".txt", audio ".webm", ".ogg" hoặc ".m4a". Đầu TXT gồm tên, ngày, giờ bắt đầu VN, thời lượng, số người nói, loại, dòng trống. Gộp token cùng người thành [m:ss] Speaker N: nội dung, phút không giới hạn.

## PowerShell nền
Từ C:\Users\StanPC\Code\ghi-am-hop chạy `Set-Location apps-script` rồi `node --test`. Không cần mạng. Quay về gốc trước đoạn dưới. .clasp.json chỉ ở máy, giữ liên kết dự án hiện tại. Không tạo lại hoặc deploy khi push.
Cache npm mặc định và việc ghi lại xác thực ở HOME bị EPERM. Đã chạy được với cache riêng, clasp 3.4.1 và bản sao xác thực tạm.

```powershell
$env:npm_config_cache="$PWD\.npm-cache"
npx.cmd --yes @google/clasp@3.4.1 --version
$clasp=(Resolve-Path .npm-cache\_npx\27bda8ea3e8461f3\node_modules\.bin\clasp.cmd).Path
# Nếu hash cache thay đổi, chọn clasp.cmd phiên bản 3.4.1 trong .npm-cache\_npx\*\node_modules\.bin
$auth=Join-Path $env:TEMP ([guid]::NewGuid().ToString()+'.json')
Copy-Item "$HOME\.clasprc.json" $auth -ErrorAction Stop
Push-Location apps-script
try {
  & $clasp status
  & $clasp --auth $auth push --force
} finally {
  Pop-Location
  Remove-Item -LiteralPath $auth
}
```
Chỉ push sau khi kiểm tra thay đổi từ editor và danh sách đúng appsscript.json, Core.js, Backend.js, Async.js. --force ghi đè mã từ xa.
## Kho chính và giao diện ghi âm
PowerShell dùng $env:GIT_DIR=".local-git"; $env:GIT_WORK_TREE="." ở gốc cho mọi lệnh Git. Không dùng .git hoặc bundle.
web/app.mjs chọn factory engine. Bridge Android thay factory, nhận id, onToken(tokens) (mảng final mới và giả thuyết hiện tại theo ms toàn buổi), onStatus(text), onChunk(blob,ext), onLimit(). Trả start(), pause(), resume(), stop() (Promise hoàn tất sau khúc và token cuối). UI giữ giờ, lưu IndexedDB và tải lên. Native phải giữ bản gốc nếu WebView bị huỷ.
## Phát hành
Kho công khai anbeoxxx/ghi-am-hop đã có origin SSH. Không cần gh. Nhạc trưởng bật Pages nguồn GitHub Actions từ S14 rồi chạy Deploy recorder bằng workflow_dispatch nếu cần. Thử https://anbeoxxx.github.io/ghi-am-hop/?mock=1 trên Chrome.
Từ gốc repo trong PowerShell, sau khi kiểm tra gitignore, chạy test, xem kỹ diff và quét bí mật toàn lịch sử kể cả commit mới. Chỉ dùng bản sao khóa deploy riêng cho kho, không in nội dung hoặc thêm .secrets vào Git.

```powershell
$env:GIT_DIR=".local-git"
$env:GIT_WORK_TREE="."
$root=$PWD.Path.Replace('\','/')
$env:GIT_SSH_COMMAND="ssh -i $root/.secrets/id_ed25519 -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=$root/.secrets/known_hosts"
git check-ignore .secrets/id_ed25519
git status -sb
node --test
git push origin main
git ls-remote origin refs/heads/main
git rev-parse HEAD
```

Hai SHA phải giống nhau. Nếu cổng 22 bị chặn, dùng git remote set-url origin ssh://git@ssh.github.com:443/anbeoxxx/ghi-am-hop.git. Không force push.
Android dùng WebMessageListener giới hạn trang chính, nativeEngine đọc từng phần JSONL. Service sở hữu audio và WorkManager gửi Drive, web không tạo bản ghi IndexedDB thứ hai. Xem android/README.md.
Apps Script sau khi kiểm tra bản editor và clasp status, chạy clasp push rồi clasp deployments. Chỉ khi có Web App đã xác minh, chạy clasp deploy -i <deploymentId> -d "v2" để giữ URL. Nếu chỉ có @HEAD thì dừng. Không đưa URL Web App vào kho.

## Windows
GAH.exe dùng WinForms net48 x64 và WebView2 mở Pages, hồ sơ riêng ở %LOCALAPPDATA%\GAH\WebView2. Giữ đồng bộ tín hiệu gah-recording, gah-unsaved, gah-idle với web/app.mjs. Xem windows/README.md. Workflow Windows thử --mock trước khi phát hành windows-latest.
GAH 1.1.0 đặt gahAudioVersion=1. Chỉ nhận chuỗi gah:watch/hide/app:<exe>/all/stop từ Internal(), chỉ chọn exe từng liệt kê trong tài liệu hiện hành. Giữ app-audio.js, input.mjs và sources.mjs trong cache web. Thử node scripts/sources-smoke.cjs, GAH.exe --list-apps apps.json và --thu-tieng ketqua.json. Lệnh --thu-tieng-mute chỉ thử khi đã mute hoặc không có phiên phát hoạt động. Xem windows/README.md. Nhánh nguon-tieng chỉ build và smoke, không phát hành.

## Tự động biên bản nháp
Đặt CLAUDE_TASK_URL (endpoint fire của Claude Code routine) và CLAUDE_TASK_TOKEN (giá trị không kèm Bearer) trong Script Properties. Thiếu một trong hai thì chỉ ghi log và bỏ qua.
Sau khi lưu bản chính, writeText gọi notifyClaudeTask_ gửi thông tin tệp và liên kết, không gửi nội dung. CLAUDE_TASK_IDS giữ tối đa 200 ID gần nhất đã nhận HTTP 200. Lỗi 429 hoặc 5xx thử lại tối đa hai lần sau 5–10 giây.
Trong editor chọn testClaudeTask rồi Run và xem Execution log. Mỗi lần chạy yêu cầu tạo phiên thật cho bản chính sửa gần nhất trong Soniox, kể cả khi đã gửi.
