"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { activeFilterCount, discoverHref, type DiscoverFacets, type DiscoverFilters, type DiscoverSort } from "@/utils/journeys/discover-filters";
import { REGIONS, VIBES } from "@/utils/journeys/types";

const regionNames = {
  downtown: "Downtown Manhattan", uptown: "Uptown Manhattan", brooklyn: "Brooklyn",
  queens: "Queens", bronx: "Bronx", staten_island: "Staten Island",
};
const vibeNames = {
  history: "History", art: "Art", absurd: "Absurd", quiet: "Quiet", food: "Food",
  night: "Night", "luxury-on-a-budget": "Luxury on a budget", solo: "Solo",
};

function toggle<Value>(values: Value[], value: Value) {
  return values.includes(value) ? values.filter(item => item !== value) : [...values, value];
}

function FilterChip({ label, count, selected, onSelect }: { label: string; count: number; selected: boolean; onSelect: () => void }) {
  if (!count && !selected) return null;
  return <button type="button" className="discover-chip" aria-pressed={selected} onClick={onSelect}>
    {label} <span className="discover-chip-count">({count})</span>
  </button>;
}

export function DiscoverFilterControls({ sort, filters, facets }: { sort: DiscoverSort; filters: DiscoverFilters; facets: DiscoverFacets }) {
  const router = useRouter();
  const [expanded, setExpanded] = useState(false);
  const [pending, startTransition] = useTransition();
  const active = activeFilterCount(filters);
  function select(updates: Partial<DiscoverFilters>) {
    if (pending) return;
    startTransition(() => router.push(discoverHref(sort, { ...filters, ...updates }), { scroll: false }));
  }

  return <div className="discover-filters">
    <button className="discover-filters-toggle" type="button" aria-expanded={expanded} aria-controls="discover-filter-options"
      onClick={() => setExpanded(open => !open)}>
      <span>Filters{active ? ` (${active})` : ""}</span><span aria-hidden="true">{expanded ? "−" : "+"}</span>
    </button>
    <fieldset id="discover-filter-options" className="discover-filter-options" data-expanded={expanded} aria-disabled={pending} aria-busy={pending}>
      <legend className="sr-only">Filter journeys</legend>
      {(filters.area.length > 0 || Object.values(facets.area).some(Boolean)) && <div className="discover-filter-group" role="group" aria-labelledby="discover-area-label">
        <p id="discover-area-label">Area</p>
        <div className="discover-chip-list">{REGIONS.map(value => <FilterChip key={value} label={regionNames[value]} count={facets.area[value]}
          selected={filters.area.includes(value)} onSelect={() => select({ area: toggle(filters.area, value) })} />)}</div>
      </div>}
      {(filters.vibe.length > 0 || Object.values(facets.vibe).some(Boolean)) && <div className="discover-filter-group" role="group" aria-labelledby="discover-interests-label">
        <p id="discover-interests-label">Interests</p>
        <div className="discover-chip-list">{VIBES.map(value => <FilterChip key={value} label={vibeNames[value]} count={facets.vibe[value]}
          selected={filters.vibe.includes(value)} onSelect={() => select({ vibe: toggle(filters.vibe, value) })} />)}</div>
      </div>}
      <div className="discover-filter-group" role="group" aria-labelledby="discover-budget-label">
        <p id="discover-budget-label">Budget</p>
        <div className="discover-chip-list">
          <FilterChip label="Any" count={facets.budget.any} selected={filters.budget === null} onSelect={() => select({ budget: null })} />
          <FilterChip label="Under $20" count={facets.budget.under20} selected={filters.budget === 20} onSelect={() => select({ budget: filters.budget ? null : 20 })} />
        </div>
      </div>
      <div className="discover-filter-group" role="group" aria-labelledby="discover-time-label">
        <p id="discover-time-label">Time</p>
        <div className="discover-chip-list">
          <FilterChip label="Any time" count={facets.time.any} selected={filters.time === null} onSelect={() => select({ time: null })} />
          <FilterChip label="Daytime" count={facets.time.daytime} selected={filters.time === "daytime"} onSelect={() => select({ time: filters.time === "daytime" ? null : "daytime" })} />
          <FilterChip label="Evening" count={facets.time.evening} selected={filters.time === "evening"} onSelect={() => select({ time: filters.time === "evening" ? null : "evening" })} />
        </div>
      </div>
    </fieldset>
  </div>;
}
