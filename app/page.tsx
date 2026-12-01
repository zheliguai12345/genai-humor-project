import Link from "next/link";
import { activeFilterCount, discoverHref, readDiscoverFilters } from "@/utils/journeys/discover-filters";
import { getDiscoverJourneys, getOwnJourneyVotes } from "@/utils/supabase/journeys";
import { getOptionalUser } from "@/utils/supabase/server";
import { DiscoverFilterControls } from "./components/discover-filters";
import { JourneyCard } from "./components/journey-card";
import { LandingHero } from "./components/landing-hero";

export default async function Discover({ searchParams }: PageProps<"/">) {
  const params = await searchParams;
  const sort = params.sort === "new" ? "new" : "top";
  const filters = readDiscoverFilters(params);
  const filtered = activeFilterCount(filters) > 0;
  const [data, user] = await Promise.all([getDiscoverJourneys(sort, filters), getOptionalUser()]);
  const ownVotes = user ? await getOwnJourneyVotes(data.journeys.map(j => j.id)) : {};
  const clearHref = discoverHref(sort);
  return <main id="main-content" className="discover-page landing-page">
    <LandingHero covers={data.filmstrip} />
    <section id="discover" className="discover-section" aria-labelledby="discover-heading">
      <h2 id="discover-heading">Discover</h2>
      <p className="discover-subtitle">Journeys people actually want to do.</p>
      <nav className="feed-tabs" aria-label="Sort journeys">
        <Link href={discoverHref("top", filters)} aria-current={sort === "top" ? "page" : undefined}>Top</Link>
        <Link href={discoverHref("new", filters)} aria-current={sort === "new" ? "page" : undefined}>New</Link>
      </nav>
      <DiscoverFilterControls sort={sort} filters={filters} facets={data.facets} />
      <div className="discover-filter-status" role="status">
        {filtered && <p>Showing {data.total} {data.total === 1 ? "journey" : "journeys"}
          {data.total > data.journeys.length && ` (first ${data.journeys.length})`}</p>}
        {filtered && data.total > 0 && <Link href={clearHref}>Clear filters</Link>}
      </div>
      {data.journeys.length ? <div className="journey-grid">
        {data.journeys.map(journey => <JourneyCard key={journey.id} journey={journey} counts={data.counts[journey.id]} currentVote={ownVotes[journey.id]} authenticated={!!user} creditOverlay truncateHook />)}
      </div> : filtered ? <div className="empty-state discover-empty">
        <p>No journeys match these filters.</p>
        <div><Link href={clearHref}>Clear filters</Link><Link href="/create">Create one →</Link></div>
      </div> : <p className="empty-state">The next journey could be yours. <Link href="/create">Create one →</Link></p>}
    </section>
  </main>;
}
