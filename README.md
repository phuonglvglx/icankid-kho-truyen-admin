# Kho truyện ICANKid

Web app đọc & nghe truyện thiếu nhi (6–10 tuổi). Admin tải PDF → hệ thống trích xuất văn bản + hình → admin duyệt/chỉnh trong Preview Editor → xuất bản.

Stack: React + TypeScript + Vite · Tailwind CSS v4 · React Router · Supabase (Free) · PDF.js · Web Speech API · Cloudflare Pages.

## Chạy dự án

```bash
npm install
cp .env.example .env   # xem hướng dẫn trong file; mặc định chạy dev với dữ liệu demo local
npm run dev
npm run build          # tsc -b && vite build (từ chối build nếu có bí mật trong biến VITE_*)
npm run lint
npm run test:unit      # kiểm thử đơn vị (node:test), gồm cả logic Edge Function
npm run test:e2e       # 3 bộ kiểm thử trình duyệt (Chrome + Playwright); xem e2e/README.md (backend Supabase là GIẢ LẬP)
npm run scan:secrets   # quét source + bundle tìm khóa bí mật
```

> Không bao giờ đưa `service_role` / secret key vào frontend hoặc biến `VITE_*`.

## Hai chế độ dữ liệu

| `VITE_DATA_SOURCE` | Dữ liệu | Đăng nhập admin |
|---|---|---|
| `local` (mặc định khi `npm run dev`) | localStorage + IndexedDB, chỉ trong trình duyệt | không có (khu `/admin` mở, có ghi chú "demo local") |
| `supabase` (mặc định khi build production) | Postgres + Storage riêng tư của Supabase | **Supabase Auth email/mật khẩu**, quyền admin kiểm tra ở database (RLS) |

Thiết lập Supabase (migration, tắt đăng ký công khai, tạo admin đầu tiên): xem [supabase/README.md](supabase/README.md).
Dữ liệu local **không** tự động chuyển lên Supabase và không bị xóa khi đổi chế độ.

## Lưu dữ liệu

| Dữ liệu | Nơi lưu | Ghi chú |
|---|---|---|
| Truyện (tên, trang, block, trạng thái) | localStorage, khóa `icankid.stories` (version 2) | Mỗi truyện có **bản nháp** và **bản xuất bản** tách biệt. Chỉ văn bản và tham chiếu ảnh. |
| Ảnh tải lên | IndexedDB `icankid-demo` | Lưu Blob (không base64), tự thu nhỏ còn tối đa 1600px. Khối ảnh chỉ giữ chuỗi tham chiếu `idb:<id>`, không bao giờ lưu Object URL. |
| Editor đang mở | localStorage, khóa `icankid.editor-leases` | Mỗi editor ghi các ảnh nó đang dùng (kể cả chưa lưu), tự hết hạn sau 5 phút nếu editor biến mất. |
| Bản sao lưu dữ liệu cũ | `icankid.stories.v1-backup`, `icankid.stories.corrupt` | Chỉ xóa khi admin yêu cầu. |
| Phiên của bé | sessionStorage (`icankid.child-session`) | Chế độ Supabase: **token phiên do máy chủ cấp** (không phải mã thô); máy chủ kiểm tra lại mọi yêu cầu. Chế độ demo local: cờ demo, **không phải bảo mật**. Mất khi đóng tab. |

### Bản nháp và bản xuất bản
- Editor luôn sửa **bản nháp**. Tự động lưu và "Lưu ngay" chỉ cập nhật bản nháp, không đổi trạng thái, không đụng bản xuất bản.
- Thư viện và trang đọc của bé chỉ dùng **bản xuất bản** (`listPublishedStories`, `getPublishedStory`). Truyện chưa từng xuất bản (hoặc đã gỡ) thì bé không đọc được.
- **Xuất bản** (có xác nhận) thay bản xuất bản bằng bản sao của bản nháp. **Chuyển về nháp** đặt bản nháp = bản xuất bản (bản xuất bản không đổi). **Gỡ khỏi thư viện** gỡ bản xuất bản, giữ bản nháp.

### Dọn ảnh không dùng
Ảnh chỉ bị xóa khi **không** nằm trong bản nháp / bản xuất bản / ảnh bìa nào, **không** được editor nào đang mở dùng (kể cả ở tab khác, kể cả chưa lưu), và đã tải lên quá 10 phút. Admin thấy số lượng sẽ xóa và phải xác nhận; mọi thứ được kiểm tra lại ngay trước khi xóa. Nếu không đọc chắc chắn được nguồn nào thì **không xóa gì** và báo lỗi.

### Nâng cấp dữ liệu cũ
Dữ liệu version 1 (một bản duy nhất) tự nâng cấp lên version 2: bản gốc được sao lưu trước, truyện đang xuất bản giữ nguyên làm bản xuất bản (bản nháp giống hệt). Dữ liệu không đọc/chuyển đổi được không bị xóa: bản gốc được giữ và admin được báo.

Component chỉ gọi `src/services/storyService.ts` / `imageService.ts`; đổi sang Supabase là thay phần cài đặt repository (`StoryRepository`, `ImageStore`).

## Trạng thái

- **Bước 1** – Khởi tạo nền tảng: xong.
- **Bước 2–3** – Giao diện, Editor, lưu nháp/xuất bản tách bản (local): xong.
- **Bước 4** – Mã Supabase (migration + RLS + Auth admin + Storage riêng tư): đã viết; cần bạn cấu hình project Supabase để dùng thật.
- **Bước 5** – Mã truy cập nhóm cho bé (migration 05 + 8 Edge Function + quản lý nhóm ở admin): đã viết và kiểm thử bằng unit test / mock; **chưa chạy với Supabase thật** — xem [supabase/README.md](supabase/README.md) để triển khai và chạy `scripts/probe-child-access.mjs`.
- **Bước 6 (A–D)** – Nhập truyện từ PDF (migration 07/08 + lõi PDF + giao diện admin): xem mục "Nhập truyện từ PDF" bên dưới. Đã kiểm thử bằng unit test và trình duyệt với backend **giả lập**; **chưa kiểm thử với Supabase thật** (người dùng đã áp dụng migration 07/08 và chạy test SQL của chúng trên production, xem `supabase/README.md`).
- **Đọc truyện thành tiếng** (Web Speech API, miễn phí, chạy trên thiết bị): xem mục "Đọc truyện thành tiếng" bên dưới. Đã kiểm thử bằng unit test và trình duyệt với `speechSynthesis` **giả**; **chưa thử trên thiết bị thật** (Chrome desktop, Chrome Android, Safari iOS).
- **Xem lại mã nhóm** (migration 09 + Edge Function `admin-get-group-code`): admin xem/sao chép/đặt lại mã của từng nhóm ở thẻ nhóm → **Xem mã**; mã được lưu mã hóa AES-256-GCM bằng khóa `CODE_VAULT_KEY` chỉ có ở Edge Function. Đã kiểm thử bằng unit test, SQL trên PostgreSQL cục bộ và trình duyệt với backend **giả lập**; **chưa áp dụng lên Supabase thật** — quy trình và rủi ro còn lại ở [supabase/README.md](supabase/README.md#két-mã-áp-dụng-lên-supabase-migration-09-và-10).
- Chưa có: nhận dạng chữ (OCR) cho PDF quét.

## Đọc truyện thành tiếng

Ở trình đọc, nút **Nghe** đọc to chữ của **đúng trang đang xem** bằng giọng đọc có sẵn trên thiết bị (`window.speechSynthesis`): không API trả phí, không khóa, không dịch vụ ngoài, không lưu âm thanh trên Supabase.

- Điều khiển: **Nghe → Tạm dừng → Tiếp tục**, và **Nghe lại** (đọc lại từ đầu trang).
- Chỉ đọc các khối chữ của trang hiện tại theo thứ tự; **không** đọc mô tả (`alt`) của ảnh và không đọc trang khác. Trang chỉ có ảnh/trang trống: không phát, hiện lời nhắn.
- **Không bao giờ tự phát**: phải bấm Nghe. Đọc xong **không** tự lật trang; lật trang, đổi truyện, rời trình đọc, đóng/ẩn tab đều **dừng** giọng đang đọc và không tự đọc trang mới.
- ICANKid là ứng dụng đọc truyện **tiếng Anh**, nên chỉ dùng giọng **tiếng Anh** (`en`, `en-*`, `eng`) trên mọi trình duyệt/thiết bị; **không bao giờ** chọn giọng tiếng Việt hay ngôn ngữ khác. Thứ tự ưu tiên: giọng cài trong máy (`localService`) → en-US → en-GB → `en` chung → locale Anh khác; hòa thì giữ thứ tự thiết bị báo. `utterance.voice` và `utterance.lang` đặt đúng giọng đã chọn. Thiết bị không có giọng Anh: **không đọc** (không rơi về giọng mặc định/giọng khác), hiện "Thiết bị chưa có giọng đọc tiếng Anh. Bé hãy thử lại trên thiết bị khác nhé!". Danh sách giọng nạp bất đồng bộ nên ứng dụng chờ sự kiện `voiceschanged` tối đa ~3 giây trước khi kết luận thiếu giọng.
- Trình duyệt không có Web Speech API: nút vẫn hiện và báo thân thiện, trình đọc dùng bình thường.
- Mã: `src/features/story-reader/speech/` (`pageSpeech.ts` lấy chữ/chia câu/chọn giọng, `speechController.ts` máy trạng thái, `useSpeech.ts` hook) và `ReaderControls.tsx`. Không liên quan tới sách lật, preload, offline hay URL ký.

**Giới hạn thật của Web Speech API** (phụ thuộc thiết bị, không phải lỗi ứng dụng):
- Giọng, chất lượng, tốc độ do hệ điều hành/trình duyệt quyết định; có máy không có giọng tiếng Anh (hiếm hơn, nhưng vẫn có thể gặp trên Linux hoặc thiết bị đã gỡ gói giọng). Một số giọng là giọng mạng, có thể cần Internet.
- Không biết được máy đang tắt tiếng/chế độ im lặng (iOS) hay tab nền: khi đó có thể không nghe thấy gì dù ứng dụng báo đang đọc.
- `pause()/resume()` không đáng tin trên một số thiết bị (đặc biệt Android Chrome): khi thiết bị không làm theo, "Tạm dừng" dừng hẳn và "Tiếp tục" đọc lại **từ câu đang đọc**.
- Chrome có thể tự ngắt đoạn rất dài: nội dung được chia theo câu, mỗi đoạn tối đa 180 ký tự (ngắt ở ranh giới từ, ưu tiên sau dấu phẩy; từ dài hơn 180 ký tự mới bị cắt cứng).
- **Trình duyệt có thể giới hạn việc phát giọng đọc**, đặc biệt khi đọc **nhiều câu nối tiếp** (câu sau được phát trong callback kết thúc câu trước, không phải trong thao tác chạm) hoặc khi **giọng đến muộn** (bé bấm Nghe lúc danh sách giọng chưa nạp, giọng tới sau mới bắt đầu đọc). Ứng dụng chỉ **bắt đầu** đọc khi bé chủ động bấm Nghe (không autoplay); còn việc trình duyệt có chấp nhận các câu nối tiếp/lần phát đến muộn hay không thì phụ thuộc từng trình duyệt (Safari iOS hay chặt hơn) và **chưa được kiểm chứng trên Safari iOS**. Khi bị chặn, trình đọc báo "Chưa đọc được trang này".
- **Watchdog**: nếu trình duyệt nhận lệnh đọc nhưng không phát tín hiệu nào (không `onstart`, `onend`, `onerror`) trong ~8 giây, hoặc đã bắt đầu mà không kết thúc trong thời hạn tính theo độ dài đoạn, ứng dụng hủy phiên đọc và báo "Chưa đọc được trang này" thay vì treo ở trạng thái "đang đọc". Thời hạn là ước lượng chung, chưa hiệu chỉnh trên thiết bị thật.
- Giọng tiếng Anh biến mất giữa lúc đọc (danh sách giọng thay đổi): phiên đọc kết thúc ở câu kế tiếp và hiện thông báo thiếu giọng.
- **Chưa thử trên thiết bị thật.** Kiểm thử tự động dùng `speechSynthesis` GIẢ nên chứng minh logic của ứng dụng chứ không chứng minh có tiếng.

## Trình đọc: chỉ hiển thị hình ảnh, chữ chỉ dùng cho giọng đọc

Sách của bé **chỉ hiển thị hình ảnh**: mỗi ảnh là một trang, không có chữ phía trên/dưới/bên cạnh ảnh, không có trang chữ riêng, không để dành chỗ trống cho chữ; ảnh giữ nguyên `object-fit: contain` và tỷ lệ thật (không cắt, không méo). Chữ của truyện **vẫn nằm trong dữ liệu** (`Story`/`StoryPage` không đổi, Supabase không đổi, Admin Preview giữ nguyên) và **chỉ dùng cho giọng đọc**.

Trang của trình đọc dựng ở tầng trình bày bởi `buildReaderPages` (`src/features/story-reader/readerPages.ts`): mỗi trang gồm **một ảnh** và `speechText` — chữ mà nút "Nghe" của trang đó đọc (không bao giờ đọc `alt`). Thứ tự theo `sortOrder` trong từng trang gốc (cùng `sortOrder` giữ thứ tự gốc), các trang gốc theo thứ tự trang.

**Gán chữ → trang ảnh** (không mất, không nhân đôi, không đổi thứ tự đọc; có test):

| Chữ nằm ở | Được đọc ở |
|---|---|
| Sau một ảnh (cho tới ảnh kế tiếp / hết trang gốc) | chính ảnh đó |
| Trước ảnh đầu tiên của cùng trang gốc | ảnh đầu tiên đó (đọc trước chữ của chính ảnh) |
| Trang gốc **chỉ có chữ** (giữa/cuối truyện) | trang ảnh **liền trước** (đọc sau chữ của trang đó) |
| Trang gốc chỉ có chữ ở **đầu truyện** (chưa có ảnh phía trước) | ảnh đầu tiên (đọc trước chữ của nó) |
| Trang gốc trống | không hiển thị, không có gì để đọc |
| **Truyện không có ảnh nào** | giữ nguyên trang chữ (để sách không bị trống); đọc chữ của từng trang |

Trang ảnh không có chữ để đọc → nút **Nghe** bị khóa (`aria-disabled`, mờ, không phát). Số trang "Trang X/N" tính theo trang ảnh của trình đọc. Hạn chế đã biết: chữ của trang chỉ-chữ được đọc cùng ảnh liền trước nên ý nghĩa có thể lệch nếu nó thật ra thuộc về ảnh sau (ví dụ tiêu đề chương); thứ tự đọc vẫn luôn đúng thứ tự truyện.

### Bố cục trình đọc: một trang / hai trang, tối đa diện tích ảnh

Reader **không còn header/chân trang của thư viện và không còn thẻ trắng bọc sách**: cả khung nhìn gồm (1) thanh trên mỏng (quay lại · tiêu đề · logo), (2) vùng sách chiếm toàn bộ phần còn lại, (3) thanh điều khiển **một hàng** nằm trong luồng ngay dưới sách (Trước · tiến trình · Nghe/Tạm dừng/Tiếp tục/Nghe lại · Tiếp; nút ≥ 44 px) nên không che hình. Màn hình thấp (≤ 500 px, điện thoại nằm ngang) ẩn thanh trên, nút quay lại chuyển vào thanh điều khiển → chỉ còn một hàng ở đáy.

| Khung nhìn thật | Số trang | Mỗi lần lật |
|---|---|---|
| rộng ≥ 700 px **và** cao ≥ 480 px (tablet dọc/ngang, desktop) | **2 trang** cạnh nhau như sách đang mở | 1 spread (2 trang) |
| còn lại (điện thoại dọc/ngang) | **1 trang** | 1 trang |

- Quyết định theo kích thước khung nhìn thật (`matchMedia`, `book/spread.ts`), không theo user-agent; đổi khi resize/xoay màn hình.
- Chế độ 2 trang dùng đúng cơ chế sẵn có của page-flip (khung rộng gấp đôi một trang, `usePortrait` tắt, `showCover` tắt): spread là [1,2], [3,4], …; **trang lẻ cuối đứng một mình bên trái, bên phải trống — không trang giả, không lặp ảnh**. Chỉ số trang hiện tại luôn là trang TRÁI của spread (số chẵn); đổi 1↔2 trang giữ đúng trang đang đọc (trang lẻ về trang trái của spread chứa nó).
- Khung spread theo tỷ lệ của **trang trái** (cơ chế đổi khung theo tỷ lệ ảnh giữ nguyên); truyện trộn dọc/ngang: ảnh của trang phải nếu khác tỷ lệ sẽ có dải trống (`contain`), không bao giờ cắt hay méo.
- **Nghe** đọc chữ của cả spread (trái rồi phải); lật spread/đổi chế độ/rời Reader hủy giọng đọc, không tự đọc spread mới. Bộ đếm hiện "Trang 3–4/12"; trình đọc màn hình nghe "Trang 3 và 4 trên 12".
- **Trang nhập mã** (`/`): không header/chân trang, hình nền phủ toàn bộ khung nhìn (hình 16:9 cao bằng khung nhìn; hai bên là chính bức hình phóng to + làm mờ khi màn hình rộng hơn 16:9); khung nhìn dọc (kể cả tablet dọc) dùng bố cục dọc riêng. Đường vào `/admin` không còn link trên trang này (gõ trực tiếp `/admin`).

## Nhập truyện từ PDF

Admin → **Thêm truyện** → chọn PDF (tối đa **20 MB và 60 trang**) → *Phân tích PDF* (đọc ngay trong trình duyệt, tối đa 3 phút) → xem báo cáo → *Tạo truyện và mở trình chỉnh sửa*.

| | Chế độ `supabase` | Chế độ demo `local` |
|---|---|---|
| PDF gốc | tải lên bucket **riêng tư** `story-pdfs` (`sources/<uuid>.pdf`), chỉ admin mở được qua URL ký ngắn hạn | **không lưu**; có cảnh báo "dữ liệu demo chỉ tồn tại trong trình duyệt" |
| Dữ liệu đọc ra | bảng `story_sources` (tên tệp, dung lượng, số trang, SHA-256, báo cáo số liệu — **không có nội dung truyện**) | không có |
| Truyện, trang, khối chữ/hình | RPC `admin_create_story` → `admin_save_draft` → `admin_set_story_status('review')` | localStorage (chữ) + IndexedDB (ảnh) |
| Ảnh | bucket `story-images`, ≤ 4 MB và cạnh dài ≤ 1600 px mỗi ảnh (nén WebP/JPEG trước khi tải) | IndexedDB |

- **Mỗi trang PDF có nội dung được render thành MỘT ảnh hoàn chỉnh** (PDF.js, cạnh dài ≤ 1600 px, đúng tỷ lệ trang): giữ nguyên mọi thứ mắt thấy khi mở PDF — chữ trên hình, chữ vector/đường nét, mặt nạ, lớp trong suốt, annotation, ô biểu mẫu. Không còn lấy ảnh nhúng riêng lẻ và không phụ thuộc số chữ của trang.
- **Chữ cho giọng đọc (TTS)** lấy từ lớp văn bản của PDF và lưu RIÊNG thành các khối chữ đứng SAU ảnh trong cùng trang truyện. Trình đọc của bé chỉ hiện ảnh; chữ này chỉ dành cho nút "Nghe". Chữ in chồng (giả in đậm) chỉ giữ một bản. Chữ nằm trong ảnh bitmap, chữ đã chuyển thành đường nét hay trong chú thích **vẫn hiện trên ảnh nhưng giọng đọc không đọc được** (**không có OCR**, không dùng dịch vụ trả phí); trang không có lớp văn bản được báo cho admin để gõ lại chữ cho giọng đọc.
- Trang trắng thật (không chữ, không vẽ gì) bị bỏ. Trang có chữ nhưng ảnh render gần như trắng vẫn được giữ kèm cảnh báo. Mọi trang không lưu được ảnh (vượt giới hạn, không nén vừa) đều có cảnh báo nêu số trang.
- Ảnh trang được lưu NGUYÊN (không nén lần hai ở bước lưu).
- Nhập là **tất cả hoặc không gì cả**: truyện tạo trước ở trạng thái `processing`; nếu lỗi ở bước nào (mạng, quota, hết phiên, kho từ chối PDF/ảnh…) thì ảnh → PDF → `story_sources` → truyện được dọn theo thứ tự ngược, và thông báo nêu rõ lỗi. Nếu chính việc dọn cũng lỗi, màn hình liệt kê phần còn sót. Truyện bị bỏ dở (đóng tab) hiện ở danh sách với "Đang xử lý PDF…" và có nút **Xóa truyện đang xử lý** (xóa cả PDF gốc). Truyện **chưa xuất bản** (`draft`/`review`) xóa được ở cuối Preview Editor (“Xóa truyện”, có xác nhận); truyện đang xuất bản không xóa được, phải “Gỡ khỏi thư viện” trước. Xóa truyện dọn **PDF gốc** ngay; **ảnh** không còn dùng được dọn bằng “Dọn ảnh không dùng” ở trang Tổng quan (ảnh mới tải lên được giữ 10 phút).
- **Ảnh bìa**: mặc định là ảnh của trang đầu tiên; đổi được ở Preview Editor. Bìa **phải là một hình có trong các trang của truyện** — nếu không, bé sẽ không xem được bìa (máy chủ chỉ ký ảnh có trong bản đã xuất bản) và `validatePublish` chặn xuất bản.
- Xuất bản chỉ được khi `validatePublish` đạt (và DB tự bảo đảm: truyện `published` ⇔ có bản xuất bản, migration 08). Bé chỉ đọc truyện **đã xuất bản** của nhóm mình, dạng chữ + hình HTML; bé không bao giờ chạm vào PDF gốc.


### Dữ liệu mẫu & mã demo
- Truyện mẫu: `src/features/stories/mock-data.ts` (cấu trúc story → pages → blocks, khớp bảng DB dự kiến).
- Mã truy cập demo (CHỈ chế độ `local`): `BEYEU2026` (`src/features/auth/mock-data.ts`). Chỉ để xem giao diện, **không phải bảo mật**. Chế độ `supabase` không dùng mã này.
- Dữ liệu lưu trong trình duyệt: truyện ở localStorage, ảnh tải lên ở IndexedDB (xem mục "Lưu dữ liệu"). Có nút khôi phục dữ liệu mẫu ở trang Tổng quan admin.
- Minh họa SVG do `node scripts/generate-illustrations.mjs` sinh ra (`public/illustrations/`).

### Các route
| Route | Nội dung |
|---|---|
| `/` | Nhập mã truy cập (chế độ Supabase: máy chủ kiểm tra mã và cấp phiên) |
| `/library` | Thư viện truyện (tìm kiếm, lọc danh mục) |
| `/story/:id` | Đọc truyện |
| `/admin` | Tổng quan |
| `/admin/stories` · `/admin/stories/new` | Danh sách truyện · thêm truyện / upload PDF (UI) |
| `/admin/stories/:id/preview` | Admin Preview Editor |
| `/admin/access-groups` | Nhóm mã truy cập: tạo, đổi tên, tìm, khóa/mở, đặt lại mã, thu hồi phiên, chọn truyện, xóa (chế độ demo local chỉ xem dữ liệu mẫu) |
