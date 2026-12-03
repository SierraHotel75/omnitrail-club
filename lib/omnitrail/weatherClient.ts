export interface HourlyWeather {
  timestampSec: number;
  temperatureC: number;
  isRaining: boolean;
  precipitationMm?: number;
  precipitationProbabilityPct?: number;
  windSpeedKmh?: number;
}

export async function fetchWeather(lat: number, lon: number, startDate: Date, days: number = 3): Promise<HourlyWeather[]> {
  const now = new Date();
  const diffDays = (startDate.getTime() - now.getTime()) / (1000 * 3600 * 24);
  
  let targetDate = startDate;
  let useHistorical = false;

  // If the race is more than 14 days in the future, we use the exact same dates from the previous year
  if (diffDays > 14) {
    useHistorical = true;
    targetDate = new Date(startDate);
    targetDate.setFullYear(now.getFullYear() - 1);
    if (targetDate.getTime() > now.getTime()) {
      targetDate.setFullYear(now.getFullYear() - 2);
    }
  } else if (diffDays < -5) {
    useHistorical = true;
  }

  const startStr = targetDate.toISOString().split('T')[0];
  const endDate = new Date(targetDate.getTime() + days * 24 * 3600 * 1000);
  const endStr = endDate.toISOString().split('T')[0];

  let url = '';
  if (useHistorical) {
    url = `https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lon}&start_date=${startStr}&end_date=${endStr}&hourly=temperature_2m,precipitation,wind_speed_10m`;
  } else {
    url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&start_date=${startStr}&end_date=${endStr}&hourly=temperature_2m,precipitation,precipitation_probability,wind_speed_10m`;
  }

  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    
    if (!data.hourly || !data.hourly.time) {
      throw new Error("Invalid weather data format");
    }

    const hourlyData: HourlyWeather[] = [];
    for (let i = 0; i < data.hourly.time.length; i++) {
      // The time is ISO string in UTC or local depending on API, Open-Meteo defaults to ISO8601
      // Note: If we use historical data, we must shift the timestamp back to the FUTURE year
      // so that it aligns with the runner's simulated date!
      const timeStr = data.hourly.time[i];
      let weatherDate = new Date(timeStr + ':00Z'); // Force UTC parse roughly
      
      if (useHistorical) {
        weatherDate.setFullYear(startDate.getFullYear()); // Shift to requested year
      }
      
      hourlyData.push({
        timestampSec: Math.floor(weatherDate.getTime() / 1000),
        temperatureC: data.hourly.temperature_2m[i] ?? 15,
        isRaining: (data.hourly.precipitation[i] || 0) > 0.5, // More than 0.5mm/h
        precipitationMm: data.hourly.precipitation[i] ?? 0,
        ...(typeof data.hourly.precipitation_probability?.[i] === 'number'
          ? { precipitationProbabilityPct: data.hourly.precipitation_probability[i] }
          : {}),
        ...(typeof data.hourly.wind_speed_10m?.[i] === 'number'
          ? { windSpeedKmh: data.hourly.wind_speed_10m[i] }
          : {}),
      });
    }
    
    return hourlyData;
  } catch (error) {
    console.error("⚠️  Erreur API Météo:", error);
    return [];
  }
}
