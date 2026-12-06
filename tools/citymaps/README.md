# City maps for Transit Lines

Turns OpenStreetMap water into the per-city map files the game reads from
`public/solo/transit/maps/cities/`: one `<id>.json` per city (a 128 × 128 water
grid over a 16 km square, base64 bits MSB-first, plus an `outer` ring: a
160 × 160 grid of 250 m cells over 40 km with the same centre) and `index.json`.
A game starts on the middle of the 16 km map and grows into the ring week by
week, up to 2.5 times as wide.

## Files

- `cities.json`: the city list (data): id, name, country, continent, centre
  lat/lon, Wikipedia article, metro systems. Edit it by hand to add a city or
  move a centre.
- `fetch_cities.py`: helper that rebuilds a *draft* list
  (`cities.draft.json`) from Wikipedia's "List of metro systems", with each city
  article's coordinates. Compare it with `cities.json` when the list changes.
- `build.py`: the pipeline. Fetches water around each centre from the Overpass
  API, rasterises it, writes the map files, `index.json` and `report.json`.
- `sheets.py`: contact sheets (PNG) of the built maps for checking by eye.
- `report.json`: per city water share, land share of the middle 52%, nudges
  and flags from the last build.
- `.cache/` (git-ignored): raw Overpass and Wikipedia responses. A re-run with a
  warm cache needs no network.

## Run

From the repo root (Docker, since the host has no numpy/scipy):

    docker run --rm -u $(id -u):$(id -g) \
      -e HOME=/w/tools/citymaps/.cache/home -e PIP_CACHE_DIR=/w/tools/citymaps/.cache/pip \
      -v "$PWD":/w -w /w/tools/citymaps python:3.12-slim \
      sh -c "pip -q install --user numpy scipy requests pillow && python build.py"

`python build.py london paris` rebuilds only those cities (index.json still
lists every file). `python build.py --outer [ids]` adds outer rings to map files
that have none (`--force` rebuilds them); `--endpoint N` asks Overpass server N
first (a failed try moves on to the next), so parallel runs on different cities
share the work.
`python build.py --index-only` rewrites index.json (names plus the
64×64 card previews in `p`) from the map files without fetching anything. Contact sheets: `python sheets.py ../../public/solo/transit/maps/cities /some/dir/citymaps`.

A full run with a cold cache takes hours (4.4 h for 215 cities in Dec 2026: one Overpass request at a
time with pauses); with a warm cache a few minutes. The outer rings add four
queries per city (about 3 minutes each city cold). Changing the Overpass query
in `build.py` changes the cache key, so everything is fetched again.

## How a map is made

1. Overpass query for a 25 km square: area water (`natural=water`,
   `waterway=riverbank|dock`, `landuse=reservoir`, not intermittent/covered),
   `natural=coastline`, and `waterway=river` centrelines.
2. Rasterise a 24 km square at 31.25 m per pixel (768 px), local
   equirectangular projection:
   - each area feature (way or multipolygon relation) is filled with an
     even-odd scanline over all its ring edges; broken relations are skipped;
   - coastlines are drawn as barriers, the pixels flood-filled into regions,
     and each region voted sea or land by samples just right (sea) and left
     (land) of the coastline segments (OSM keeps land on the left);
   - river centrelines are drawn about 280 m wide where the river's area
     polygon is at least 80 m wide, bridging gaps up to 1.5 km (bridges,
     unmapped stretches); rivers with no polygon only if `width` ≥ 40 m.
     Narrow streams and canals drop out.
3. Take the middle 16 km (512 px), downsample 4 × 4 by majority to 128 × 128,
   remove water blobs under 10 cells and land specks under 6 cells.
4. If the middle 52% (where the first stations go) is under 50% land, the
   centre moves (0.5 km steps, at most 4 km) to the nearest spot with at least
   60% land; the file's lat/lon is the moved centre and `report.json` notes it.
   Maps still under 45% land are flagged there.
5. The outer ring: four Overpass queries (2 × 2 tiles, about 22 km each, so
   no single query is bigger than a map's) for a 44 km square around the
   final centre, merged by element id, rasterised the same way at 62.5 m per
   pixel, and the middle 40 km downsampled 4 × 4 to 160 × 160. Each ring cell
   is exactly 2 × 2 map cells, so the game lays the map over the ring's middle
   64 × 64 and blurs the seam.
