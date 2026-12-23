import { Link } from 'react-router-dom'

interface LogoProps {
  to?: string
  size?: 'sm' | 'lg'
}

/** Logo "Kho truyện ICANKid": biểu tượng sách + sao, chữ "Kho truyện" nhỏ phía trên, "ICANKid" lớn. */
export function Logo({ to = '/', size = 'sm' }: LogoProps) {
  const big = size === 'lg'
  return (
    <Link
      to={to}
      className="inline-flex items-center gap-3 rounded-2xl focus-visible:outline-4 focus-visible:outline-offset-4 focus-visible:outline-plum"
    >
      <img src="/illustrations/logo.svg" alt="" width={128} height={128} className={big ? 'size-16 sm:size-20' : 'size-11 short:size-8'} />
      <span className="flex flex-col font-display font-extrabold leading-none">
        <span className={`text-forest ${big ? 'text-xl sm:text-2xl' : 'text-sm short:text-[10px]'}`}>Kho truyện</span>
        <span className={big ? 'text-4xl sm:text-5xl' : 'text-2xl short:text-lg'}>
          <span className="text-forest">ICAN</span>
          <span className="text-orange">Kid</span>
        </span>
      </span>
    </Link>
  )
}
