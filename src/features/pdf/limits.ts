/**
 * Giới hạn xử lý PDF. Một nguồn duy nhất cho giao diện, lõi trích xuất và (ở bước sau) bucket "story-pdfs".
 * Hai con số 20 MB / 60 trang phải khớp với migration 20261208000007 (file_size_limit và check page_count).
 */
export const MAX_PDF_SIZE_MB = 20
export const MAX_PDF_SIZE_BYTES = MAX_PDF_SIZE_MB * 1024 * 1024
export const MAX_PDF_PAGES = 60

/** Mỗi khối chữ không vượt quá độ dài này (cột story_blocks.content cho tối đa 20000). */
export const MAX_TEXT_BLOCK_CHARS = 4000

/**
 * Ảnh sau khi xử lý PHẢI nhỏ hơn mức này TRƯỚC KHI tải lên Storage (bucket story-images giới hạn 10 MB;
 * chừa dư địa lớn để không bao giờ chạm trần, và để trang đọc của bé tải nhanh).
 */
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024
/** Cạnh dài nhất của ảnh xuất ra (khớp MAX_DIMENSION của imageProcessing để không bị xử lý lại lần hai). */
export const MAX_IMAGE_DIMENSION = 1600

/** Ảnh nhúng nhỏ hơn mức này (đơn vị điểm của trang, hoặc điểm ảnh) bị coi là trang trí và bỏ qua. */
export const MIN_IMAGE_DISPLAY_POINTS = 40
export const MIN_IMAGE_PIXELS = 32
/** Ảnh chiếm dưới tỷ lệ diện tích trang này bị coi là trang trí. */
export const MIN_IMAGE_PAGE_AREA_RATIO = 0.01
/** Tỷ lệ cạnh dài/ngắn vượt mức này (đường kẻ, thanh ngang…) bị bỏ qua. */
export const MAX_IMAGE_ASPECT_RATIO = 12

/** Ngân sách toàn tệp (tránh làm cạn bộ nhớ trình duyệt và kho ảnh vì một PDF quá nhiều ảnh). */
export const MAX_IMAGES_PER_DOCUMENT = 150
export const MAX_TOTAL_IMAGE_BYTES = 60 * 1024 * 1024
/** Cùng một ảnh lặp lại ở từng này trang trở lên (logo, nền) bị coi là trang trí và bỏ. */
export const REPEATED_IMAGE_MIN_PAGES = 3
/** Chỉ hình chiếm không quá tỷ lệ diện tích trang này mới có thể bị coi là trang trí lặp lại (logo). */
export const MAX_REPEATED_AREA_RATIO = 0.25
/** Tổng thời gian xử lý tối đa trước khi bỏ cuộc. */
export const MAX_EXTRACTION_MS = 3 * 60 * 1000
