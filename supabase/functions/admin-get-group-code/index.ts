// Triển khai với:  supabase functions deploy admin-get-group-code --no-verify-jwt
// (function tự xác thực: JWT admin + kiểm tra is_admin trong database; trả mã đã giải của MỘT nhóm, không bao giờ trả danh sách mã.)
import { serve } from '../_shared/runtime.ts'

serve('admin-get-group-code')
