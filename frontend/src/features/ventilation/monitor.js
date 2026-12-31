import { alertLimits, warnings } from '../../data/rooms.js';

export function reading(row) {
  return {
    temp: row.temperature, hum: row.humidity, co2: row.co2_ppm_estimate ?? row.co2,
    people: row.people, speed: row.fan_speed,
  };
}

function mean(rows, field) {
  const values = rows.map(row => row[field]).filter(Number.isFinite);
  return values.length ? values.reduce((a,b) => a+b, 0) / values.length : null;
}

export function monitor(sensors, roomNames = sensors.map(row => row.room)) {
  const groups = new Map(roomNames.map(name => [name, []]));
  const devices = sensors.filter(row => groups.has(row.room)).map(row => ({
    ...reading(row), id: row.device_id, device: row.device_id, name: row.room,
    at: Date.parse(row.measured_at),
  }));
  for (const device of devices) {
    groups.get(device.name).push(device);
  }
  const rooms = Array.from(groups, ([name, rows]) => ({
    ...alertLimits, id: name, name, live: true,
    temp: mean(rows,'temp'), hum: mean(rows,'hum'), co2: mean(rows,'co2'),
    people: rows.filter(row => row.people != null).sort((a,b) => b.at-a.at)[0]?.people,
  }));
  const complete = rooms.length && rooms.every(room => room.people != null);
  return { devices, rooms, summary: {
    temp: mean(devices,'temp')?.toFixed(1), hum: mean(devices,'hum')?.toFixed(1),
    co2: mean(devices,'co2')?.toFixed(0),
    people: complete ? rooms.reduce((total,r) => total+r.people, 0) : null,
    occupied: rooms.filter(r => r.people > 0).length,
    alerts: devices.some(d => d.temp != null || d.hum != null || d.co2 != null)
      ? rooms.reduce((total,r) => total+warnings(r).length, 0) : null,
  }};
}
