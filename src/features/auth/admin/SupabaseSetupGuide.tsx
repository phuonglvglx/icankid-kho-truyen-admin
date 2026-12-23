import { Logo } from '@/components/Logo'

/** Màn hình hướng dẫn khi chọn nguồn Supabase nhưng chưa cấu hình (hoặc cấu hình sai) kết nối. Không dùng dữ liệu giả. */
export function SupabaseSetupGuide({ problem }: { problem: string }) {
  return (
    <div className="mx-auto flex min-h-screen max-w-2xl flex-col gap-5 px-4 py-10">
      <Logo to="/" />
      <section role="alert" className="rounded-3xl bg-white p-6 shadow-toy">
        <h1 className="mb-2 text-2xl font-extrabold">Chưa kết nối được Supabase</h1>
        <p className="mb-4 rounded-2xl bg-[#ffe3e0] px-4 py-3 font-semibold text-[#a3321d]">{problem}</p>

        <h2 className="mb-2 text-lg font-bold">Cách cấu hình</h2>
        <ol className="list-decimal space-y-2 pl-6 text-base">
          <li>
            Mở <strong>Supabase Dashboard</strong>, chọn project, vào <strong>Project Settings → API</strong> (hoặc nút{' '}
            <strong>Connect</strong> ở đầu trang).
          </li>
          <li>
            Sao chép <strong>Project URL</strong> (dạng <code>https://xxxx.supabase.co</code>) vào{' '}
            <code>VITE_SUPABASE_URL</code>.
          </li>
          <li>
            Sao chép khóa <strong>anon public</strong> (hoặc <strong>Publishable key</strong>) vào{' '}
            <code>VITE_SUPABASE_ANON_KEY</code>.
          </li>
          <li>
            Tạo file <code>.env</code> ở thư mục gốc dự án từ <code>.env.example</code>, điền hai giá trị trên và đặt{' '}
            <code>VITE_DATA_SOURCE=supabase</code>, rồi khởi động lại <code>npm run dev</code>.
          </li>
        </ol>

        <p className="mt-4 rounded-2xl bg-butter px-4 py-3 text-base">
          <strong>Tuyệt đối không</strong> dùng khóa <code>service_role</code> hay <code>secret</code> ở đây: mọi biến{' '}
          <code>VITE_*</code> đều nằm trong mã gửi tới trình duyệt. Xem thêm <code>supabase/README.md</code> để áp dụng
          migration và tạo tài khoản admin đầu tiên.
        </p>
      </section>
    </div>
  )
}
