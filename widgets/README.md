# Widget authoring

Create a UTF-8 JSON file and share it with anyone using Arcbar. They can import it through **Settings → Widgets → Install widget…**.

```json
{
  "version": 1,
  "id": "your-name.utc-clock",
  "name": "UTC",
  "description": "The current time in UTC.",
  "display": { "type": "clock", "utc": true }
}
```

Choose a stable ID such as `your-name.utc-clock`. Each dot-separated segment starts with a lowercase letter and can contain lowercase letters, digits, and hyphens. The full ID may be up to 80 characters. Importing the same ID updates that widget and preserves its placement. The name may be up to 32 characters, the description up to 160, and the file up to 16 KiB.

| Display | Fields | Shows |
| --- | --- | --- |
| `text` | `value` up to 48 characters | A static badge |
| `clock` | Optional `utc` boolean, defaults to `false` | Local time or UTC |
| `battery` | | Charge percentage when available |
| `cpu` | | CPU utilization |
| `memory` | | Memory utilization |
| `json` | `url`, `field`, `sample`, `refreshSeconds` | A text, number, or boolean from a public HTTPS JSON endpoint |

An optional top-level `link` opens an HTTPS page in the default browser when clicked.

For a widget backed by your own API, supply a display object like the one below. Replace the URL with an endpoint you publish that returns a JSON object such as `{"status":"Operational"}`. Arcbar reads the named top-level field.

```json
{
  "type": "json",
  "url": "https://example.com/widget.json",
  "field": "status",
  "sample": "Operational",
  "refreshSeconds": 60
}
```

The endpoint must allow cross-origin reads and return at most 64 KiB. Use a refresh interval from 15 to 3600 seconds. Placing the widget on the bar starts requests. Arcbar sends requests without credentials and requires a direct response. Settings shows the source host and renders the supplied sample. The manifest format powers Arcbar's own rendering and click actions, so it can be used without a build step.
