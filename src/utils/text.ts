/** Bỏ dấu tiếng Việt + chữ thường, để bé gõ "tho" vẫn tìm ra "Thỏ". */
export function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .trim()
}
