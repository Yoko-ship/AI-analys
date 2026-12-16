import "./pageSkeleton.css";

/** The outline of a page while its code or first data is on the way. */
export function PageSkeleton({ label }) {
  return <div className="page-skeleton" role="status">
    <span className="page-skeleton-label">{label}</span>
    <span className="page-skeleton-title" aria-hidden="true" />
    <span className="page-skeleton-tools" aria-hidden="true" />
    <RowSkeleton />
  </div>;
}

export function RowSkeleton({ rows = 8, compact = false }) {
  return <div className={`row-skeleton${compact ? " row-skeleton--compact" : ""}`} aria-hidden="true">
    {Array.from({ length: rows }, (_, i) => <span key={i} className="row-skeleton-row"><i /><b /><em /></span>)}
  </div>;
}
