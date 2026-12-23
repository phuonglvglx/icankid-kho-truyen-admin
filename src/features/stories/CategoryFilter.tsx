import type { CategoryId } from '@/types/story'
import { CATEGORIES } from './categories'
import { FILTER_ICONS, FILTER_KIND } from './categoryIcons'

export type CategoryFilterValue = CategoryId | 'all'

interface CategoryFilterProps {
  value: CategoryFilterValue
  onChange: (value: CategoryFilterValue) => void
}

/** Các nút lọc dạng viên thuốc có biểu tượng riêng; tự xuống dòng khi hết chỗ. Kiểu dáng: library.css. */
export function CategoryFilter({ value, onChange }: CategoryFilterProps) {
  const options: { id: CategoryFilterValue; label: string }[] = [{ id: 'all', label: 'Tất cả' }, ...CATEGORIES]
  return (
    <div role="group" aria-label="Lọc theo danh mục" className="lib-filters">
      {options.map((option) => {
        const active = option.id === value
        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={active}
            data-kind={FILTER_KIND[option.id]}
            onClick={() => onChange(option.id)}
            className={`lib-filter${active ? ' is-active' : ''}`}
          >
            <span className="lib-filter-icon">{FILTER_ICONS[option.id]}</span>
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
