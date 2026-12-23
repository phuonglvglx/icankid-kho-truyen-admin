// Triển khai với:  supabase functions deploy validate-child-session --no-verify-jwt
// (function tự xác thực: phiên của trẻ qua header x-child-session, hoặc JWT admin + kiểm tra is_admin trong database.)
import { serve } from '../_shared/runtime.ts'

serve('validate-child-session')
