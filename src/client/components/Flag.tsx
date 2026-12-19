import { countryName } from '../../shared/countries';
import { flagUrl } from '../render/flags';

/** Country flag. `size` is the height; rectangular flags are 4:3. */
export function Flag({ code, size = 24, round = false }: { code: string; size?: number; round?: boolean }) {
  const url = flagUrl(code);
  const style = round
    ? { width: size, height: size, borderRadius: '50%', objectFit: 'cover' as const }
    : { width: Math.round(size * (4 / 3)), height: size, borderRadius: Math.max(3, Math.round(size * 0.12)) };
  return url ? (
    <img className="flag" src={url} alt={countryName(code)} title={countryName(code)} style={style} draggable={false} />
  ) : (
    <span className="flag flag-fallback" style={style}>
      {code}
    </span>
  );
}
