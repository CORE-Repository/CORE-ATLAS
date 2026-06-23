# Dashboard

Next.js dashboard for the current paper pipeline.

## Runtime contract

The dashboard reads only from the canonical graph outputs in:

- `../data/fully-mapped-graph/graph.sqlite`
- `../data/fully-mapped-graph/graph.json`

It does not depend on:

- snapshot-era exports
- legacy interim/final dataset trees
- static copies under `public/data`

## Run

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Active views

- `overview`
- `graph`
- `catalog`
- `architecture`

The graph view is built from the single canonical dataset and can be filtered to the strict Industry 5.0 subset without switching data sources.
