// Chỉ để tsc kiểm tra kiểu cho các Edge Function khi không có Deno trên máy phát triển. Deno thật không dùng tệp này.
declare const Deno: {
  serve(handler: (request: Request) => Response | Promise<Response>): unknown
  env: { get(name: string): string | undefined }
}
