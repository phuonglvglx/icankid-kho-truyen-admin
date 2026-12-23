let counter = 0

/** Id tạm cho block mới tạo ở client (bước sau database sẽ cấp id thật). */
export function makeLocalId(prefix: string): string {
  counter += 1
  return `${prefix}-${Date.now().toString(36)}-${counter}`
}
