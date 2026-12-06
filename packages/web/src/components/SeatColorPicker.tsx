import { useT } from '../i18n/context.tsx';

export const SEAT_COLORS = ['red', 'blue', 'orange', 'white', 'green', 'brown'] as const;
export type SeatColor = (typeof SEAT_COLORS)[number];

export interface SeatColorPickerProps {
  /** 已被其他座位選用的顏色集合；這些按鈕會停用（除非與 `selected` 相同）。 */
  taken: ReadonlySet<string>;
  selected?: string | null;
  disabled?: boolean;
  legend?: string;
  testIdPrefix?: string;
  onSelect: (color: SeatColor) => void;
}

/** 六色棋子選擇器：standalone 大廳入座與 hosted 房間 `seatMeta` 選色共用。 */
export function SeatColorPicker({
  taken,
  selected = null,
  disabled = false,
  legend,
  testIdPrefix = 'seat-color',
  onSelect,
}: SeatColorPickerProps) {
  const t = useT();
  return (
    <fieldset className="seat-picker">
      <legend>{legend ?? t('lobby.selectSeat')}</legend>
      <ul className="color-list">
        {SEAT_COLORS.map((color) => {
          const isSelected = selected === color;
          const isTaken = taken.has(color) && !isSelected;
          return (
            <li key={color}>
              <button
                type="button"
                className={`button button--chip color-choice color-choice--${color}${isSelected ? ' button--tab--active' : ''}`}
                data-testid={`${testIdPrefix}-${color}`}
                aria-pressed={selected !== null ? isSelected : undefined}
                disabled={disabled || isTaken}
                onClick={() => onSelect(color)}
              >
                {t('lobby.color.' + color)}
              </button>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}
