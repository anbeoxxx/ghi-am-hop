# GAH Online (bản thử): ghi họp Teams trên Galaxy Tab S11

App riêng, cài song song với GAH. Bỏ thử: gỡ GAH Online, GAH cũ và dữ liệu giữ nguyên. Chờ các bản ghi gửi xong trước khi gỡ.

## Chuẩn bị một lần
1. Settings > Security and privacy > Auto Blocker > Off.
2. Cài `gah-online.apk` từ bản phát hành `android-online`. Mở app, nhập URL và mã trong Cài đặt của trang như GAH.
3. Trên thanh xanh chọn **Họp online**, bấm **Bộ thu** và làm theo từng bước: bật USB debugging, bật Wireless debugging, ghép bằng mã 6 số (nhập mã ngay trên thông báo của GAH Online, giữ hộp mã mở).
4. Thấy "Bộ thu sẵn sàng" là xong. Sau khi khởi động lại máy, mở app lúc có Wi-Fi để bộ thu tự bật lại.

Không ghép được thì cắm cáp vào Stan PC và chạy `android/bat-bo-thu.ps1`.

## Họp
Vào Teams, rồi mở GAH Online, chọn Họp online, bấm Ghi. Hai vạch "Người kia" và "Anh" phải nhảy. Dòng đỏ nói bên nào mất tiếng. Tắt mic trong Teams không tắt mic của GAH: dùng nút **Tắt giọng anh**.

## Khi có lỗi
Bộ thu > Gửi báo cáo kỹ thuật. Báo cáo không có lời họp, tên cuộc họp, token hay URL.

## Nên biết
- USB debugging phải để bật. Vài app ngân hàng không chịu, khi đó vào Bộ thu > Tắt bộ thu và gỡ lỗi.
- Bộ thu hay tắt khi khóa màn hình: Developer options > Default USB configuration > No data transfer.
- App nào tự cấm thu âm thì bộ thu cũng không thu được.

Mã dựa trên JemRec, scrcpy, Myna và libadb-android, xem NOTICE-GAH-ONLINE.md.
