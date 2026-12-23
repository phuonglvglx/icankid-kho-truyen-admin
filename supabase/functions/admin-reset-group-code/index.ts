// Triển khai với:  supabase functions deploy admin-reset-group-code --no-verify-jwt
// (function tự xác thực: phiên của trẻ qua header x-child-session, hoặc JWT admin + kiểm tra is_admin trong database.)
import { serve } from '../_shared/runtime.ts'

serve('admin-reset-group-code')
