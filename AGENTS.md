# Ghi âm họp live

Repo công khai, không commit key, token, accessCode, URL upload, .clasprc.json hoặc dữ liệu họp. Không làm sạch hay khử ồn audio. Đọc DRIVE RULES và PROJECT REGISTRY trong 05. AI System trước thao tác Drive.

## Hai lớp
- Laptop dùng PWA tĩnh trên GitHub Pages. Galaxy Tab S11 dùng Kotlin foreground service loại microphone để ghi và stream khi tắt màn hình, có thể dùng lại UI qua WebView. Web ở web/, Android làm sau.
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
GitHub kết nối với anbeoxxx. Kho dự kiến anbeoxxx/ghi-am-hop và link thử https://anbeoxxx.github.io/ghi-am-hop/?mock=1 chưa phát hành. Watcher chưa tìm thấy gh.exe. Kiểm tra bằng where.exe gh, gh auth status và gh api user --jq .login trước khi tạo kho.
Bật Pages nguồn GitHub Actions. Sau khi chạy node --test và quét lịch sử, git push origin main tự chạy pages.yml. Đối chiếu git ls-remote origin refs/heads/main với git rev-parse HEAD và thử mock trên Chrome.
Apps Script sau khi kiểm tra bản editor và clasp status, chạy clasp push rồi clasp deployments. Chỉ khi có Web App đã xác minh, chạy clasp deploy -i <deploymentId> -d "v2" để giữ URL. Nếu chỉ có @HEAD thì dừng. Không đưa URL Web App vào kho.
