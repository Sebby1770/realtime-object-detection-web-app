// A fragment stays in the browser. Only bundled examples have a link.
// Rebuild from the site path so private query parameters never get copied.
export function exampleLink(location, source, query) {
  const url = new URL(location);
  url.search = "";
  if (source.kind === "video" && source.run?.fixture) url.searchParams.set("demo", "bench");
  else if (source.kind !== "gallery") return null;
  const params = new URLSearchParams();
  for (const label of query.include.length ? query.include : [""]) params.append("find", label);
  for (const label of query.exclude) params.append("without", label);
  if (query.mode === "any") params.set("match", "any");
  if (query.minCount !== 1) params.set("count", query.minCount);
  if (query.confidence !== 0.35) params.set("score", Math.round(query.confidence * 100));
  url.hash = params.toString();
  return url.href;
}

export function readExample(hash, labels) {
  if (hash.length > 4096) return null;
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  if (!params.has("find")) return null;
  const known = new Set(labels.map(item => item.label));
  const values = key => [...new Set(params.getAll(key).filter(value => known.has(value)))];
  const include = values("find");
  const exclude = values("without").filter(label => !include.includes(label));
  const integer = (key, fallback, min, max) => {
    const value = Number(params.get(key));
    return Number.isInteger(value) && value >= min && value <= max ? value : fallback;
  };
  return {include, exclude, mode:params.get("match") === "any" ? "any" : "all",
    minCount:integer("count", 1, 1, 5), confidence:integer("score", 35, 5, 95) / 100};
}
