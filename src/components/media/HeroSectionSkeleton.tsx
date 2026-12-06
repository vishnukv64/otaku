/**
 * HeroSectionSkeleton - Loading state for the Zine lead story (zine-home.html "Loading").
 */

export function HeroSectionSkeleton() {
  return (
    <div
      className="grid grid-cols-1 md:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] gap-12 pt-10 pb-8 border-b border-rule"
      aria-busy="true"
      aria-label="Loading"
    >
      <div>
        <span className="block h-2.5 mt-1.5 w-[44%] bg-raised" />
        <span className="block h-[84px] my-3.5 bg-raised" />
        <span className="block h-3 mt-2.5 w-[72%] bg-raised" />
        <span className="block h-3 mt-2.5 w-[72%] bg-raised" />
        <span className="block h-11 w-[300px] max-w-full mt-[22px] bg-raised" />
      </div>
      <span className="hidden md:block h-[260px] bg-raised" />
    </div>
  )
}
