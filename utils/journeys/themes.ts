export type Theme = { title: string; line: string };
export const WILD_IDEA_LIMIT = 200;

export function truncateWildIdea(value: string) {
  return Array.from(value).slice(0, WILD_IDEA_LIMIT).join("");
}

export function themeIdea({ title, line }: Theme) {
  return truncateWildIdea(line ? `${title} — ${line}` : title);
}

// Fallback only. The primary source for Create-page themes is the terms table.
export const THEMES: Theme[] = [
  { title: "The Background Character Experience", line: "For one day, you're not the main character." },
  { title: "An Alien's First Day on Earth", line: "Explain humanity through New York." },
  { title: "The City Is Sending You Messages", line: "Every sign is a clue, even when nobody meant it to be." },
  { title: "A Day Designed by Your Five Senses", line: "No famous landmarks. Just five unforgettable sensations." },
  { title: "A Letter From Someone Who Never Existed", line: "You've inherited a letter from a stranger in 1926." },
  { title: "Museum of Lost Futures", line: "The futures New York once imagined but never became." },
  { title: "Cyberpunk on a Student Budget", line: "Find a neon city hiding inside ordinary New York." },
];
