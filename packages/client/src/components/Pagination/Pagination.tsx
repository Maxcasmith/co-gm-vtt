import { Button } from '../Button/Button.tsx';
import './Pagination.css';

interface PaginationProps {
  /** One-based page number. */
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  disabled?: boolean;
}

export function Pagination({ page, totalPages, onPageChange, disabled = false }: PaginationProps) {
  if (totalPages <= 1) return null;

  const currentPage = Math.max(1, Math.min(page, totalPages));

  return (
    <nav className="pagination" aria-label="Pagination">
      <Button type="button" variant="outline" color="secondary" disabled={disabled || currentPage <= 1} onClick={() => onPageChange(currentPage - 1)}>← Prev</Button>
      <span className="pagination__info" aria-live="polite" aria-atomic="true">Page {currentPage} of {totalPages}</span>
      <Button type="button" variant="outline" color="secondary" disabled={disabled || currentPage >= totalPages} onClick={() => onPageChange(currentPage + 1)}>Next →</Button>
    </nav>
  );
}
