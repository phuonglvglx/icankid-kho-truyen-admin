// Triển khai với:  supabase functions deploy child-get-story --no-verify-jwt
// (function tự xác thực: phiên của trẻ qua header x-child-session, hoặc JWT admin + kiểm tra is_admin trong database.)
import { serve } from '../_shared/runtime.ts'

serve('child-get-story')
