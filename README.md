# MapMyRun – Running Route Builder

A lightweight, browser-based running route planner built with vanilla JavaScript and [Leaflet.js](https://leafletjs.com/).

## Features

- **Interactive map** powered by OpenStreetMap
- **Click to place waypoints** – routes automatically snap to roads and footpaths via OSRM
- **Drag markers** to fine-tune your route
- **Undo / Clear** – step back one point or reset the whole route
- **Live stats** – distance, estimated finish time, and waypoint count update in real time
- **Configurable pace & units** – km or miles, any pace
- **Save & reload routes** – stored locally in the browser (no account needed)
- **Responsive design** – works on desktop and mobile

## Usage

Open `index.html` in any modern browser – no build step or server required.

```
open index.html   # macOS
xdg-open index.html   # Linux
```

### Building a route

1. Click anywhere on the map to drop the **start** waypoint (green **S**).
2. Keep clicking to add more waypoints – each segment is routed along real roads.
3. The **last** waypoint is shown in red (**E**).
4. Drag any marker to adjust the route.
5. Give your route a name, then click **Save Route**.

### Saved routes

Saved routes appear in the left panel. Click a card to reload it on the map; click ✕ to delete.

## Tech stack

| Tool | Purpose |
|------|---------|
| [Leaflet.js 1.9](https://leafletjs.com/) | Interactive map |
| [OpenStreetMap](https://www.openstreetmap.org/) | Map tiles |
| [OSRM public API](http://project-osrm.org/) | Road-snapping routing (foot profile) |
| `localStorage` | Route persistence |

No framework, no build tool, no API key required.

## License

MIT
