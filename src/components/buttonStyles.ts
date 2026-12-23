export type ButtonVariant = 'primary' | 'secondary' | 'green' | 'pink' | 'white' | 'danger'
export type ButtonSize = 'sm' | 'md' | 'lg'

const base =
  'inline-flex cursor-pointer select-none items-center justify-center gap-2 rounded-full border-2 border-transparent font-display font-bold text-ink ' +
  'transition duration-150 hover:-translate-y-0.5 hover:shadow-toy active:translate-y-0.5 active:shadow-none ' +
  'focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-plum ' +
  'disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50'

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-orange hover:bg-[#ffa63d]',
  secondary: 'bg-lime hover:bg-[#cbe650]',
  green: 'bg-leaf hover:bg-[#aedb78]',
  pink: 'bg-blush hover:bg-[#f3bfe2]',
  white: 'border-ink/20 bg-white hover:bg-butter',
  danger: 'bg-[#ffb3b3] hover:bg-[#ff9d9d]',
}

const sizes: Record<ButtonSize, string> = {
  sm: 'min-h-10 px-4 py-1 text-base shadow-toy-sm',
  md: 'min-h-12 px-6 py-2 text-lg shadow-toy-sm',
  lg: 'min-h-16 min-w-0 px-3 py-3 text-xl shadow-toy sm:px-8 sm:text-2xl',
}

export function buttonClass(variant: ButtonVariant = 'primary', size: ButtonSize = 'md', extra = '') {
  return `${base} ${variants[variant]} ${sizes[size]} ${extra}`.trim()
}
