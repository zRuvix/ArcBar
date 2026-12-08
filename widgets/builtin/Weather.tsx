import { useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { readPref, useFetched, usePref, WEATHER_PLACE, writePref, type Place } from "../prefs";
import type { WidgetProps } from "../types";

/**
 * Weather, laid out like the GitHub widget: the sky's emoji with now · high ·
 * low on one line, and under it the next 24 hours as two rows of rounded
 * squares, each coloured by that hour's temperature (icy blue, through
 * green and yellow, to red), blue where rain is likely; this hour pulses.
 * Unlike the glass widgets it sits on a solid sky of its own: blue by day,
 * deep navy at night, grey under cloud, slate in rain, ice in snow, violet
 * in a storm. Data from Open-Meteo (free, no account or key).
 *
 * Where: the place set in Settings › Widgets, or until then the city of
 * Windows' time zone (only that city's name is looked up). Fahrenheit where
 * the region uses it. Refreshes every 15 minutes; click for the forecast.
 */

type Sky = "clear" | "partly" | "cloudy" | "fog" | "drizzle" | "rain" | "snow" | "storm";

/** WMO weather codes, as Open-Meteo gives them. */
function skyOf(code: number): Sky {
  if (code === 0) return "clear";
  if (code <= 2) return "partly";
  if (code === 3) return "cloudy";
  if (code === 45 || code === 48) return "fog";
  if (code >= 51 && code <= 57) return "drizzle";
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return "rain";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
  if (code >= 95) return "storm";
  return "cloudy";
}

const SKY_NAMES: Record<Sky, string> = {
  clear: "Clear",
  partly: "Partly cloudy",
  cloudy: "Cloudy",
  fog: "Fog",
  drizzle: "Drizzle",
  rain: "Rain",
  snow: "Snow",
  storm: "Thunderstorm",
};

type Forecast = {
  current: { temperature_2m: number; weather_code: number; is_day: number };
  daily: { temperature_2m_max: number[]; temperature_2m_min: number[] };
  /** The next 24 hours, this one first. */
  hourly?: { time: string[]; temperature_2m: number[]; precipitation_probability: (number | null)[] };
};

/** The sky as an emoji, as the GitHub widget has its flame. */
const SKY_EMOJI: Record<Sky, [day: string, night: string]> = {
  clear: ["☀️", "🌙"],
  partly: ["⛅", "☁️"],
  cloudy: ["☁️", "☁️"],
  fog: ["🌫️", "🌫️"],
  drizzle: ["🌦️", "🌧️"],
  rain: ["🌧️", "🌧️"],
  snow: ["❄️", "❄️"],
  storm: ["⛈️", "⛈️"],
};

/** An hour's square colour, from its temperature in °C. Rain likely: blue. */
function hourColour(celsius: number, rain: number | null): string {
  if ((rain ?? 0) >= 50) return "#3d7bff";
  const stops: [number, string][] = [
    [-5, "#9cc8ff"],
    [5, "#5fc4f0"],
    [14, "#4fd6a0"],
    [20, "#9be15d"],
    [26, "#ffd84d"],
    [32, "#ff9f43"],
    [38, "#ff5a4e"],
  ];
  return (stops.find(([t]) => celsius <= t) ?? stops[stops.length - 1])[1];
}

const fahrenheit = () => /-(US|LR|MM|BS|BZ|KY|PW)\b/.test(navigator.language);

/** The city in Windows' time zone ("Asia/Kolkata" → Kolkata), found once. */
const GUESS = "arcbar.weather.guess";
function useGuessedPlace(enabled: boolean): Place | null {
  const [place, setPlace] = useState<Place | null>(() => readPref<Place | null>(GUESS, null));
  useEffect(() => {
    if (!enabled || place) return;
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";
    const city = zone.split("/").pop()?.replace(/_/g, " ");
    if (!city || zone.startsWith("Etc")) return;
    fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&name=${encodeURIComponent(city)}`)
      .then((r) => r.json())
      .then((json: { results?: { name: string; latitude: number; longitude: number }[] }) => {
        const hit = json.results?.[0];
        if (!hit) return;
        const found = { name: hit.name, lat: hit.latitude, lon: hit.longitude };
        writePref(GUESS, found);
        setPlace(found);
      })
      .catch(() => {});
  }, [enabled, place]);
  return place;
}

const DEMO: Forecast = {
  current: { temperature_2m: 24, weather_code: 1, is_day: 1 },
  daily: { temperature_2m_max: [27], temperature_2m_min: [18] },
  hourly: {
    time: Array.from({ length: 24 }, (_, i) => String(i)),
    temperature_2m: Array.from({ length: 24 }, (_, i) => 22 + 5 * Math.sin((i - 4) / 3.8)),
    precipitation_probability: Array.from({ length: 24 }, (_, i) => (i >= 15 && i <= 17 ? 70 : 5)),
  },
};

export function WeatherWidget({ demo }: WidgetProps) {
  const [chosen] = usePref<Place | null>(WEATHER_PLACE, null);
  const guessed = useGuessedPlace(!demo && !chosen);
  const place = chosen ?? guessed;
  const unit = fahrenheit() ? "fahrenheit" : "celsius";
  const url = place
    ? `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}` +
      `&current=temperature_2m,weather_code,is_day&daily=temperature_2m_max,temperature_2m_min` +
      `&hourly=temperature_2m,precipitation_probability&forecast_hours=24` +
      `&timezone=auto&forecast_days=2&temperature_unit=${unit}`
    : null;
  const { data: fetched } = useFetched<Forecast>(url, 15 * 60_000, "arcbar.weather.cache", !demo);
  const data = demo ? DEMO : fetched;

  if (!data) {
    return (
      <button className="cell weather-widget sky-cloudy is-day is-loading" title="Weather: looking it up…" aria-label="Weather">
        <span className="wx-stats">
          <span aria-hidden>☁️</span>
          <span>Weather</span>
        </span>
      </button>
    );
  }

  const sky = skyOf(data.current.weather_code);
  const day = data.current.is_day === 1;
  const temp = Math.round(data.current.temperature_2m);
  const hi = Math.round(data.daily.temperature_2m_max[0]);
  const lo = Math.round(data.daily.temperature_2m_min[0]);
  const name = demo ? "Your city" : place?.name ?? "";
  // The squares are coloured in °C, whatever unit the numbers are in.
  const celsius = (t: number) => (unit === "fahrenheit" ? ((t - 32) * 5) / 9 : t);
  const hours = (data.hourly?.temperature_2m ?? []).slice(0, 24).map((t, i) => ({
    temp: Math.round(t),
    rain: data.hourly?.precipitation_probability[i] ?? null,
    colour: hourColour(celsius(t), data.hourly?.precipitation_probability[i] ?? null),
  }));
  const rainSoon = hours.findIndex((h) => (h.rain ?? 0) >= 50);
  return (
    <button
      className={`cell weather-widget is-button sky-${sky} ${day ? "is-day" : "is-night"}`}
      title={
        `${name}: ${SKY_NAMES[sky]}, ${temp}°\nHigh ${hi}° · Low ${lo}°` +
        (rainSoon === 0 ? "\nRain likely now" : rainSoon > 0 ? `\nRain likely in ${rainSoon} h` : "") +
        "\nOpen the forecast"
      }
      onClick={() => !demo && void openUrl(`https://www.google.com/search?q=${encodeURIComponent(`weather ${name}`)}`).catch(() => {})}
    >
      <span className="wx-stats">
        <span aria-hidden>{SKY_EMOJI[sky][day ? 0 : 1]}</span>
        <span>
          <b>{temp}°</b> now
        </span>
        <span>
          <b>{hi}°</b> high
        </span>
        <span>
          <b>{lo}°</b> low
        </span>
      </span>
      {hours.length > 0 && (
        <span className="wx-grid" aria-hidden>
          {hours.map((h, i) => (
            <i
              key={i}
              className={`wx-hour${i === 0 ? " is-now" : ""}`}
              style={{ background: h.colour }}
              title={`${i === 0 ? "Now" : `In ${i} h`}: ${h.temp}°${(h.rain ?? 0) >= 50 ? `, ${h.rain}% rain` : ""}`}
            />
          ))}
        </span>
      )}
    </button>
  );
}
