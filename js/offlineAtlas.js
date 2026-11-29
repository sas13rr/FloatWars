/**
 * Awaryjny generator geograficzny offline (gdy nie uda się pobrać world-atlas z CDN).
 * Zawiera uproszczone, rozpoznawalne kontury kontynentów i głównych wysp
 * z lekkim proceduralnym urozmaiceniem linii brzegowej.
 */

import { hash2D } from './geoMath.js';

const BASE_CONTINENTS = [
  // Ameryka Północna
  [
    [-165, 65], [-152, 70], [-134, 69], [-115, 68], [-94, 68], [-82, 62],
    [-64, 59], [-55, 52], [-66, 44], [-71, 41], [-76, 35], [-81, 25],
    [-83, 29], [-90, 29], [-97, 26], [-96, 19], [-88, 21], [-83, 10],
    [-78, 8], [-85, 11], [-94, 15], [-105, 20], [-110, 24], [-117, 32],
    [-124, 41], [-125, 49], [-136, 58], [-152, 60], [-164, 55], [-165, 65],
  ],
  // Grenlandia
  [
    [-52, 60], [-42, 61], [-32, 68], [-20, 76], [-28, 82], [-54, 81],
    [-68, 76], [-56, 68], [-52, 60],
  ],
  // Ameryka Południowa
  [
    [-78, 9], [-71, 12], [-62, 10], [-51, 2], [-44, -2], [-35, -6],
    [-38, -14], [-41, -22], [-48, -26], [-54, -34], [-62, -39], [-66, -46],
    [-69, -54], [-74, -52], [-73, -40], [-71, -30], [-71, -18], [-81, -5],
    [-79, 2], [-78, 9],
  ],
  // Eurazja (Europa + Bliski Wschód + Azja)
  [
    [-9, 37], [-9, 43], [-2, 43], [-4, 48], [2, 51], [8, 54], [10, 58],
    [5, 61], [12, 66], [20, 70], [32, 70], [42, 67], [60, 70], [80, 73],
    [105, 75], [135, 71], [168, 66], [176, 62], [162, 56], [142, 54],
    [136, 44], [129, 35], [126, 38], [121, 39], [122, 31], [116, 22],
    [109, 20], [108, 12], [103, 2], [99, 13], [94, 17], [88, 22],
    [80, 14], [77, 8], [73, 19], [68, 24], [61, 25], [56, 26], [51, 29],
    [56, 23], [60, 22], [53, 16], [44, 13], [39, 21], [35, 29], [33, 31],
    [36, 37], [27, 37], [26, 41], [29, 41], [41, 42], [38, 45], [32, 46],
    [28, 42], [24, 38], [21, 37], [19, 42], [14, 45], [16, 41], [18, 40],
    [15, 38], [12, 42], [8, 44], [3, 42], [-2, 37], [-6, 36], [-9, 37],
  ],
  // Wielka Brytania
  [
    [-5, 50], [1, 51], [2, 53], [-1, 55], [-2, 58], [-5, 58], [-6, 55], [-4, 52], [-5, 50],
  ],
  // Irlandia
  [
    [-10, 52], [-6, 52], [-6, 55], [-9, 55], [-10, 52],
  ],
  // Islandia
  [
    [-24, 64], [-14, 64], [-14, 66], [-23, 66], [-24, 64],
  ],
  // Afryka
  [
    [-6, 35], [3, 37], [11, 37], [11, 33], [20, 32], [25, 32], [32, 31],
    [35, 26], [40, 18], [43, 12], [51, 11], [47, 4], [41, -2], [40, -11],
    [35, -19], [33, -26], [28, -33], [20, -35], [17, -32], [14, -22],
    [12, -12], [9, -2], [9, 4], [3, 6], [-5, 5], [-12, 7], [-17, 14],
    [-16, 22], [-10, 30], [-6, 35],
  ],
  // Madagaskar
  [
    [44, -25], [47, -25], [50, -14], [49, -12], [45, -16], [44, -25],
  ],
  // Japonia (Honsiu + Kiusiu + Hokkaido)
  [
    [130, 31], [132, 34], [137, 35], [141, 36], [141, 41], [145, 44],
    [142, 45], [139, 40], [136, 37], [131, 34], [130, 31],
  ],
  // Indonezja / Sumatra + Jawa + Borneo
  [
    [95, 5], [105, -6], [114, -8], [114, -7], [103, -2], [97, 3], [95, 5],
  ],
  [
    [109, 1], [116, 6], [119, 1], [115, -3], [110, -3], [109, 1],
  ],
  // Australia
  [
    [114, -22], [122, -17], [131, -12], [136, -12], [142, -11], [146, -18],
    [153, -26], [151, -34], [147, -38], [138, -36], [129, -32], [115, -34],
    [113, -26], [114, -22],
  ],
  // Nowa Zelandia
  [
    [167, -46], [173, -41], [178, -37], [174, -35], [171, -42], [167, -46],
  ],
];

/**
 * Zagęszcza krawędzie wielokątów deterministycznym szumem brzegowym,
 * aby tryb offline miał organiczną, pikselową linię brzegową.
 */
function roughenRing(ring, iterations = 2) {
  let pts = ring;
  for (let iter = 0; iter < iterations; iter += 1) {
    const next = [];
    for (let i = 0; i < pts.length - 1; i += 1) {
      const a = pts[i];
      const b = pts[i + 1];
      next.push(a);

      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const dist = Math.hypot(dx, dy);
      if (dist > 2.2) {
        const mx = (a[0] + b[0]) * 0.5;
        const my = (a[1] + b[1]) * 0.5;
        const nx = -dy / dist;
        const ny = dx / dist;
        const jitter = (hash2D(Math.round(mx * 10), Math.round(my * 10), 701 + iter * 17) - 0.5) * dist * 0.22;
        next.push([mx + nx * jitter, my + ny * jitter]);
      }
    }
    next.push(pts[pts.length - 1]);
    pts = next;
  }
  return pts;
}

let cachedOfflinePolygons = null;

/**
 * Zwraca listę wielokątów w tym samym formacie co decodeTopoJsonLand:
 * Array<Array<Array<[lon, lat]>>>
 */
export function getOfflineLandPolygons() {
  if (!cachedOfflinePolygons) {
    cachedOfflinePolygons = BASE_CONTINENTS.map((ring) => [roughenRing(ring, 2)]);
  }
  return cachedOfflinePolygons;
}
