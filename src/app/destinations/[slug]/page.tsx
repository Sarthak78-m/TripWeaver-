import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { TripMap } from "@/components/TripMap";
import type { Coordinates, DestinationLookupResult, KitchenType } from "@/data/types";
import { computeRouteSummary } from "@/lib/geo/routeService";
import { getDestinationWeather } from "@/lib/geo/weatherService";
import { HighlightThumb } from "./HighlightThumb";

export const dynamic = "force-dynamic";

interface DiningSpot {
  name: string;
  specialty: string;
  note: string;
}

interface DestinationDetail {
  slug: string;
  name: string;
  state: string;
  region: string;
  tagline: string;
  overview: string[];
  bestSeason: string;
  recommendedDays: number;
  recommendedGuests: number;
  budgetEstimatePerPerson: string;
  accessSummary: string;
  stayZones: string[];
  defaultAmenities: string[];
  defaultDietary: string[];
  familyHighlights: Array<{
    title: string;
    detail: string;
    coordinates?: Coordinates;
  }>;
  vegDining: DiningSpot[];
  kitchenType?: KitchenType;
  sourceLabel?: string;
  coordinates?: Coordinates;
}

const CURATED_COORDINATES: Record<string, Coordinates> = {
  tarkarli: { lat: 16.0389, lng: 73.4673 },
  rishikesh: { lat: 30.0869, lng: 78.2676 },
  manali: { lat: 32.2432, lng: 77.1892 },
  coorg: { lat: 12.3375, lng: 75.8069 },
  ooty: { lat: 11.4102, lng: 76.695 },
  ladakh: { lat: 34.1526, lng: 77.5771 },
  kutch: { lat: 23.7337, lng: 69.8597 },
  alibaug: { lat: 18.6414, lng: 72.8722 },
  ganpatipule: { lat: 17.1449, lng: 73.2665 },
};

const DESTINATION_DETAILS: DestinationDetail[] = [
  {
    slug: "tarkarli",
    name: "Tarkarli",
    state: "Maharashtra",
    region: "Konkan Coast",
    tagline:
      "Clear turquoise coves, Sindhudurg heritage, and calm Malvani family shores.",
    overview: [
      "Tarkarli sits along southern Maharashtra's clearest stretch of coastline where the Karli River meets the Arabian Sea. Unlike busier party beaches, it favors unhurried mornings, gentle swimming coves, and family-run seaside stays.",
      "Staying between Tarkarli Beach and Devbag keeps boat rides, Sindhudurg Fort ferries, and coastal sunset points within 15–20 minutes, minimizing daily car fatigue for elders and younger travelers.",
    ],
    bestSeason: "October – March",
    recommendedDays: 4,
    recommendedGuests: 4,
    budgetEstimatePerPerson: "₹11,500 – ₹15,500",
    accessSummary:
      "~390 km drive from Solapur (~8 hrs) · ~475 km from Pune (~9.5 hrs) · Kudal railhead (~32 km)",
    stayZones: ["Tarkarli Beach Road", "Devbag Peninsula", "Malvan Town"],
    defaultAmenities: ["Beachside", "Swimming Pool", "Parking"],
    defaultDietary: ["Vegetarian", "Jain"],
    familyHighlights: [
      {
        title: "Sindhudurg Sea Fort Ferry",
        detail:
          "Morning jetty crossing from Malvan to Chhatrapati Shivaji Maharaj's historic island fort with shaded rampart walks.",
      },
      {
        title: "Karli Backwater Boating",
        detail:
          "Calm estuary cruise past Tsunami Island and mangrove banks—ideal during late afternoon golden hour.",
      },
      {
        title: "Devbag Sangam Sunset",
        detail:
          "Wide flat sandbar where river and sea meet, suited for relaxed barefoot walks and family photography.",
      },
      {
        title: "Assisted Snorkeling & Glass-Bottom Rides",
        detail:
          "Safe beginner-friendly reef viewing options coordinated around morning tide visibility.",
      },
    ],
    vegDining: [
      {
        name: "Atithi Bamboo (Veg Thali Wing)",
        specialty: "Malvani vegetarian thali & sol kadhi",
        note: "Consistent spice levels; advance request covers mild family plates.",
      },
      {
        name: "Chaitanya Pure Veg Kitchen",
        specialty: "Ukadiche modak, bhakri & seasonal sabzi",
        note: "Separate vegetarian preparation preferred by visiting families.",
      },
      {
        name: "Hotel Swami Veg Dining, Malvan",
        specialty: "South Indian breakfasts & dal-khichdi",
        note: "No-onion, no-garlic preparations available on pre-order.",
      },
      {
        name: "Resort Homestyle Buffet",
        specialty: "Poha, amboli & kokum sharbat",
        note: "Ideal breakfast anchor before early jetty departures.",
      },
    ],
  },
  {
    slug: "rishikesh",
    name: "Rishikesh",
    state: "Uttarakhand",
    region: "Garhwal Foothills",
    tagline:
      "Sacred Ganga banks, sattvic cafes, and serene Himalayan foothill walks.",
    overview: [
      "Rishikesh offers one of India's most welcoming settings for pure-vegetarian and multi-generational travel. The entire sacred town corridor is strictly vegetarian and alcohol-free, making dining effortless for observant families.",
      "Tapovan and Swarg Ashram provide scenic riverfront promenades, gentle yoga sessions, and convenient access to the evening Ganga aarti without strenuous trekking.",
    ],
    bestSeason: "September – November, February – April",
    recommendedDays: 4,
    recommendedGuests: 4,
    budgetEstimatePerPerson: "₹12,000 – ₹17,500",
    accessSummary:
      "Flight to Dehradun (DED, ~35 min drive) or rail to Haridwar (~45 min drive)",
    stayZones: ["Tapovan", "Swarg Ashram", "Muni Ki Reti"],
    defaultAmenities: ["Wi-Fi", "Breakfast", "Family Suites"],
    defaultDietary: ["Vegetarian", "Jain"],
    familyHighlights: [
      {
        title: "Parmarth Niketan Ganga Aarti",
        detail:
          "Soulful sunset lamp ceremony beside the river steps with organized seating for families and seniors.",
      },
      {
        title: "Ram Jhula & Janki Setu Promenade",
        detail:
          "Flat riverfront walkways lined with bookshops, ashram gardens, and Himalayan foothills views.",
      },
      {
        title: "Beatles Ashram Heritage Walk",
        detail:
          "Peaceful forested compound featuring meditation domes and iconic mural art.",
      },
      {
        title: "Gentle Family Rafting (Optional)",
        detail:
          "Mild Brahmpuri stretch suitable for first-timers during calm seasonal flow windows.",
      },
    ],
    vegDining: [
      {
        name: "Chotiwala Classic, Swarg Ashram",
        specialty: "North Indian pure-veg thalis & lassi",
        note: "Historic family landmark with quick service and Jain choices.",
      },
      {
        name: "Sitting Elephant Riverview",
        specialty: "Garhwali vegetarian plates & paneer mains",
        note: "Elevator access available for multi-generational dining.",
      },
      {
        name: "Little Buddha Cafe",
        specialty: "Sattvic bowls, herbal teas & fresh bakes",
        note: "Relaxed riverside terrace overlooking Laxman Jhula views.",
      },
      {
        name: "Madras Cafe, Tapovan",
        specialty: "Crisp dosas, idlis & filter coffee",
        note: "Dependable light breakfast and early dinner option.",
      },
    ],
  },
  {
    slug: "manali",
    name: "Manali",
    state: "Himachal Pradesh",
    region: "Kullu Valley",
    tagline: "Cedar temples, pine-valley resorts, and panoramic Solang excursions.",
    overview: [
      "Tucked high in the Kullu Valley, Manali blends brisk mountain air with accessible heritage sites and comfortable resort infrastructure. Travelers can keep days scenic and easy rather than chasing steep treks.",
      "Staying slightly outside Mall Road along the Naggar or Log Huts corridor gives families quieter valley views, reliable parking, and heated-pool resort options during cooler shoulder months.",
    ],
    bestSeason: "March – June, October – November",
    recommendedDays: 5,
    recommendedGuests: 4,
    budgetEstimatePerPerson: "₹15,000 – ₹22,000",
    accessSummary:
      "Flight to Bhuntar (KUU, ~1.5 hrs) or scenic drive from Chandigarh (~7 hrs)",
    stayZones: ["Log Huts Road", "Naggar / Aleo", "Old Manali Edge"],
    defaultAmenities: ["Swimming Pool", "Breakfast", "Parking"],
    defaultDietary: ["Vegetarian"],
    familyHighlights: [
      {
        title: "Hadimba Devi Cedar Grove",
        detail:
          "16th-century pagoda-style temple shaded by towering deodar pines, close to town.",
      },
      {
        title: "Solang Valley Cable Car",
        detail:
          "Sweep above alpine meadows with crisp snow-peak panoramas—great alternative to steep hikes.",
      },
      {
        title: "Naggar Castle & Art Gallery",
        detail:
          "Quiet riverside heritage village showcasing wood-and-stone Himachali architecture.",
      },
      {
        title: "Atal Tunnel Day Loop (Weather Permitting)",
        detail:
          "Smooth paved drive opening onto stark Lahaul valley vistas with short photo stops.",
      },
    ],
    vegDining: [
      {
        name: "Chopsticks (Veg Section), Mall Road",
        specialty: "Steaming veg momos, thukpa & comfort bowls",
        note: "Warm indoor dining after crisp evening strolls.",
      },
      {
        name: "Sher-e-Punjab Pure Veg Outlet",
        specialty: "Dal makhani, tandoori roti & seasonal sabzi",
        note: "Reliable family portion sizes near central Manali.",
      },
      {
        name: "Cafe 1947 (Veg Wood-Fired Kitchen)",
        specialty: "Fresh pastas, pizzas & riverside seating",
        note: "Pleasant midday lunch stop beside the Manalsu stream.",
      },
      {
        name: "Vaishno Dhaba, Naggar Road",
        specialty: "Rajma-chawal & fresh parathas",
        note: "Simple, low-spice homestyle meals en route to Naggar.",
      },
    ],
  },
  {
    slug: "coorg",
    name: "Coorg",
    state: "Karnataka",
    region: "Western Ghats",
    tagline:
      "Misty coffee estates, shaded waterfalls, and unhurried Kodava hospitality.",
    overview: [
      "Surrounded by cardamom groves and towering silver oaks, Coorg (Kodagu) rewards families looking to slow down. Instead of ticking off crowded checklists, mornings unfold with plantation walks and fresh estate coffee.",
      "Choosing a central Madikeri or Kushalnagar estate resort puts Abbey Falls, Dubare Elephant Camp, and Tibetan monastery gardens within comfortable half-day loops.",
    ],
    bestSeason: "October – March",
    recommendedDays: 4,
    recommendedGuests: 4,
    budgetEstimatePerPerson: "₹13,500 – ₹19,000",
    accessSummary:
      "Flight to Mysuru (MYQ, ~3 hrs) or Kannur (CNN, ~3 hrs) · Overnight rail to Mysuru",
    stayZones: ["Madikeri Estate Belt", "Kushalnagar", "Virajpet Hills"],
    defaultAmenities: ["Swimming Pool", "Breakfast", "Family Suites"],
    defaultDietary: ["Vegetarian"],
    familyHighlights: [
      {
        title: "Guided Coffee & Spice Plantation Walk",
        detail:
          "Shaded trails explaining Arabica coffee, pepper, and cardamom cultivation with estate tastings.",
      },
      {
        title: "Abbey Falls Viewing Bridge",
        detail:
          "Short stepped walk through coffee estates to a roaring Western Ghats cascade.",
      },
      {
        title: "Dubare Elephant Camp",
        detail:
          "Morning riverfront interaction overlooking the Cauvery with educational sessions for kids.",
      },
      {
        title: "Namdroling Golden Temple, Bylakuppe",
        detail:
          "Serene Tibetan monastery complex with vast painted halls and calm courtyard gardens.",
      },
    ],
    vegDining: [
      {
        name: "Udupi The Veg, Madikeri",
        specialty: "Pure-veg South Indian thalis & dosa spreads",
        note: "Clean, central option with Jain-compatible selections.",
      },
      {
        name: "Raintree Heritage (Veg Menu)",
        specialty: "Kodava veg curry, akki roti & steamed rice cakes",
        note: "Cozy colonial bungalow ambiance ideal for family dinners.",
      },
      {
        name: "Coorg Cuisine (Veg Specialties)",
        specialty: "Kadambuttu rice dumplings & bamboo shoot curry",
        note: "Authentic regional vegetarian dishes prepared mild on request.",
      },
      {
        name: "Ainmane Cafe & Specialty Coffee",
        specialty: "Estate pour-overs, honey cakes & light snacks",
        note: "Great mid-afternoon break with take-home coffee beans.",
      },
    ],
  },
  {
    slug: "ooty",
    name: "Ooty",
    state: "Tamil Nadu",
    region: "Nilgiri Hills",
    tagline: "Heritage toy trains, botanical gardens, and misty Nilgiri tea slopes.",
    overview: [
      "Ooty has charmed multi-generational Indian families for decades thanks to its manageable elevations, lush public gardens, and iconic blue Nilgiri Mountain Railway winding up from Mettupalayam and Coonoor.",
      "Pairing one day around Ooty's lake and botanical lawns with a quieter Coonoor tea-estate excursion creates a varied yet completely unhurried mountain break.",
    ],
    bestSeason: "October – June",
    recommendedDays: 4,
    recommendedGuests: 4,
    budgetEstimatePerPerson: "₹12,500 – ₹17,500",
    accessSummary:
      "Flight to Coimbatore (CJB, ~3 hrs scenic drive) or rail via Mettupalayam",
    stayZones: ["Charring Cross / Upper Bazaar", "Lovedale", "Coonoor Ridge"],
    defaultAmenities: ["Swimming Pool", "Breakfast", "Parking"],
    defaultDietary: ["Vegetarian", "Jain"],
    familyHighlights: [
      {
        title: "Nilgiri Mountain Railway Joyride",
        detail:
          "Historic UNESCO toy-train leg between Ooty and Coonoor past eucalyptus forests and viaducts.",
      },
      {
        title: "Government Botanical Gardens",
        detail:
          "55 acres of tiered lawns, fern houses, and a 20-million-year-old fossil tree with bench stops.",
      },
      {
        title: "Doddabetta Peak Tea & Observatory",
        detail:
          "Nilgiris' highest paved viewpoint with telescope views on clear mornings.",
      },
      {
        title: "Tea Factory & Chocolate Museum",
        detail:
          "Interactive peek into orthodox tea rolling plus family-favorite homemade Nilgiri chocolates.",
      },
    ],
    vegDining: [
      {
        name: "Adyar Ananda Bhavan (A2B), Ooty",
        specialty: "Pure-veg ghee roast dosa, thalis & filter coffee",
        note: "Dependable hygiene, quick turnover, and kid-friendly sweets.",
      },
      {
        name: "Nahar's Sidewalk Cafe",
        specialty: "Wood-fired vegetarian pizzas & bakery treats",
        note: "Warm cozy seating right by Charring Cross.",
      },
      {
        name: "Sri Saravana Bhavan",
        specialty: "Traditional Tamil vegetarian meals & tiffins",
        note: "Easy breakfast stop prior to Coonoor toy-train departure.",
      },
      {
        name: "Earl's Secret (Veg Course)",
        specialty: "Garden-grown vegetable soups & continental mains",
        note: "Scenic conservatory dinner suited for a celebratory night.",
      },
    ],
  },
  {
    slug: "ladakh",
    name: "Ladakh",
    state: "Ladakh (UT)",
    region: "Trans-Himalaya",
    tagline:
      "Golden monasteries, high-altitude lakes, and carefully paced mountain air.",
    overview: [
      "Ladakh rewards thoughtful planning more than almost any destination in India. Its high desert landscapes—whitewashed stupas, apricot orchards in Nubra, and shifting blues at Pangong Tso—leave lasting impressions when approached calmly.",
      "TripWeaver builds strict acclimatization buffers into Days 1 and 2 around Leh before ascending over Khardung La or Chang La, ensuring comfortable pacing for first-time high-altitude families.",
    ],
    bestSeason: "May – September",
    recommendedDays: 6,
    recommendedGuests: 4,
    budgetEstimatePerPerson: "₹24,000 – ₹34,000",
    accessSummary:
      "Direct morning flight to Kushok Bakula Rimpochee Airport, Leh (IXL)",
    stayZones: ["Leh Upper Tukcha", "Nubra / Hunder", "Pangong Cottages"],
    defaultAmenities: ["Wi-Fi", "Breakfast", "Family Suites"],
    defaultDietary: ["Vegetarian", "Jain"],
    familyHighlights: [
      {
        title: "Shanti Stupa & Leh Palace Views",
        detail:
          "Gentle late-afternoon acclimation outing overlooking the Indus valley and Stok Kangri peaks.",
      },
      {
        title: "Thiksey & Hemis Monasteries",
        detail:
          "Dramatic hillside Tibetan Buddhist complexes rich in murals, prayer wheels, and mountain calm.",
      },
      {
        title: "Hunder Cold-Desert Sand Dunes",
        detail:
          "Surreal dune vistas framed by snow peaks in lower-altitude Nubra Valley.",
      },
      {
        title: "Pangong Tso Lakeside Morning",
        detail:
          "Unforgettable color shifts across the iconic high-altitude brackish lake.",
      },
    ],
    vegDining: [
      {
        name: "Gesmo Restaurant (Veg Menu), Fort Rd",
        specialty: "Warming veg thukpa, momos & fresh bakery loaves",
        note: "Longtime Leh favorite with dependable vegetarian prep.",
      },
      {
        name: "Neha Snacks Pure Veg",
        specialty: "North Indian thalis, chaat & mild khichdi",
        note: "Strong choice for Jain & no-onion-garlic meals in Leh.",
      },
      {
        name: "The Tibetan Kitchen (Veg Classics)",
        specialty: "Thenthuk noodle soup & steamed veg dumplings",
        note: "Hydrating, light evening meal ideal while acclimatizing.",
      },
      {
        name: "Bon Appetit, Changspa",
        specialty: "Wood-fired vegetarian fare & garden seating",
        note: "Panoramic sunset views over the Leh valley.",
      },
    ],
  },
  {
    slug: "kutch",
    name: "Kutch",
    state: "Gujarat",
    region: "Great Rann & Bhuj",
    tagline:
      "Luminous white salt flats, artisan craft villages, and festive Kutchi thalis.",
    overview: [
      "Winter transforms the Great Rann of Kutch into a vast crystalline mirror stretching toward the horizon. Pairing a Rann stay near Dhordo with Bhuj's heritage palaces and Mandvi's calm shoreline delivers remarkable cultural variety.",
      "With Gujarat's deeply rooted pure-vegetarian and Jain culinary heritage, Kutch is one of the easiest regions in the country for dietary-strict multi-generational families.",
    ],
    bestSeason: "November – February",
    recommendedDays: 4,
    recommendedGuests: 4,
    budgetEstimatePerPerson: "₹14,000 – ₹21,000",
    accessSummary:
      "Direct flight or overnight rail to Bhuj (BHJ) · ~85 km drive to Dhordo",
    stayZones: ["Dhordo / Rann Edge", "Bhuj Heritage Belt", "Mandvi Coast"],
    defaultAmenities: ["Swimming Pool", "Breakfast", "Parking"],
    defaultDietary: ["Vegetarian", "Jain"],
    familyHighlights: [
      {
        title: "White Rann Sunset & Full-Moon Walk",
        detail:
          "Stroll out onto endless shimmering salt flats as pastel evening light fades over the desert.",
      },
      {
        title: "Nirona & Hodka Artisan Villages",
        detail:
          "Meet masters of Rogan painting, bell-making, and mirror-work embroidery directly in their courtyards.",
      },
      {
        title: "Kalo Dungar (Black Hill) Panorama",
        detail:
          "Highest point in Kutch offering sweeping views over the salt marsh meeting the sky.",
      },
      {
        title: "Vijay Vilas Palace & Mandvi Beach",
        detail:
          "Sandstone seaside palace with sculpted domes and quiet Arabian Sea sands.",
      },
    ],
    vegDining: [
      {
        name: "Toran / Kutchi Rasoi, Bhuj",
        specialty: "Unlimited pure-veg Kutchi & Gujarati thali",
        note: "Seasonal bajra rotlo, undhiyu, and mild sweet kadhi.",
      },
      {
        name: "Umed Bhavan Pure Veg Dining",
        specialty: "Jain-friendly sabzis, khichdi & farsan snacks",
        note: "Dedicated no-root-vegetable options prepared cleanly.",
      },
      {
        name: "Bhuj House Courtyard Meals",
        specialty: "Curated homestyle Kutchi vegetarian platters",
        note: "Quiet heritage dining ideal for celebratory evenings.",
      },
      {
        name: "Mandvi Chowpatty Dabeli Stalls",
        specialty: "Original Kutchi dabeli & roasted peanuts",
        note: "Signature afternoon snack on the way back from the beach.",
      },
    ],
  },
  {
    slug: "alibaug",
    name: "Alibaug",
    state: "Maharashtra",
    region: "Raigad Coast",
    tagline:
      "Breezy pool villas, palm-fringed coves, and effortless weekend drives.",
    overview: [
      "Alibaug is the quintessential short coastal escape for Pune and Solapur families seeking spacious private villas, swimming pools, and clean sandy beaches without airport transfers.",
      "Dividing time between Nagaon or Kihim's quiet stretches and a low-tide walk to historic Kolaba Fort keeps the itinerary restorative and light on driving.",
    ],
    bestSeason: "October – March",
    recommendedDays: 3,
    recommendedGuests: 4,
    budgetEstimatePerPerson: "₹9,500 – ₹14,000",
    accessSummary:
      "~145 km drive from Pune (~3.5 hrs) · ~385 km from Solapur (~7.5 hrs) · Mumbai Ro-Ro ferry",
    stayZones: ["Nagaon Beach", "Kihim / Awas", "Varsoli"],
    defaultAmenities: ["Beachside", "Swimming Pool", "Parking"],
    defaultDietary: ["Vegetarian", "Jain"],
    familyHighlights: [
      {
        title: "Kolaba Sea Fort Low-Tide Walk",
        detail:
          "Stroll or take a horse-drawn cart across the receding seabed to explore centuries-old stone ramparts.",
      },
      {
        title: "Nagaon & Kihim Morning Sands",
        detail:
          "Casuarina-lined shores perfect for unhurried family walks and gentle coastal breezes.",
      },
      {
        title: "Kanakeshwar Forested Hill Temple",
        detail:
          "Cool shaded climb with panoramic sea views for active morning travelers.",
      },
      {
        title: "Pool-Villa Downtime",
        detail:
          "Dedicated unscheduled afternoons at private garden villas—ideal for reunions and multi-gen groups.",
      },
    ],
    vegDining: [
      {
        name: "Sanman Pure Veg Section, Alibaug",
        specialty: "Homestyle Konkani veg thali & kokum drinks",
        note: "Classic family stop near town center with quick turnover.",
      },
      {
        name: "Hotel Aparanta Dining",
        specialty: "Pithla-bhakri, dal fry & Maharashtrian sabzis",
        note: "Comfortable AC seating and mild preparations for kids.",
      },
      {
        name: "Bohemyan Blue Courtyard Cafe",
        specialty: "Garden pizzas, fresh salads & artisan coffees",
        note: "Relaxed shaded patio between Alibaug and Mandwa.",
      },
      {
        name: "Aahar Pure Veg, Nagaon",
        specialty: "Morning poha, upma & Jain-friendly thalis",
        note: "Convenient walk from Nagaon beachside villas.",
      },
    ],
  },
  {
    slug: "ganpatipule",
    name: "Ganpatipule",
    state: "Maharashtra",
    region: "Ratnagiri Coast",
    tagline:
      "Golden crescent beaches, seaside temple calm, and Ratnagiri hospitality.",
    overview: [
      "Framed by rolling green hills and a wide sweep of clean golden sand, Ganpatipule offers one of Konkan's most peaceful family retreats. The iconic 400-year-old Swayambhu Ganpati Temple sits steps from the shoreline.",
      "Its equidistant drive from both Pune and Solapur makes it an easy 3-day trip combining temple serenity, coastal drives past Aare-Ware viewpoints, and classic pure-vegetarian Konkani meals.",
    ],
    bestSeason: "October – March",
    recommendedDays: 3,
    recommendedGuests: 4,
    budgetEstimatePerPerson: "₹9,000 – ₹13,500",
    accessSummary:
      "~340 km drive from Pune (~7.5 hrs) · ~375 km from Solapur (~7.5 hrs) · Ratnagiri railhead (~25 km)",
    stayZones: ["Temple Beachfront", "Malund–Aare Road", "Malgund Village"],
    defaultAmenities: ["Beachside", "Swimming Pool", "Parking"],
    defaultDietary: ["Vegetarian", "Jain"],
    familyHighlights: [
      {
        title: "Swayambhu Ganpati Shoreline Darshan",
        detail:
          "Peaceful morning temple visit followed by the scenic Pradakshina hill path overlooking the waves.",
      },
      {
        title: "Aare-Ware Coastal Drive",
        detail:
          "Twin crescent beaches linked by a winding clifftop road famous for sunset photography.",
      },
      {
        title: "Prachin Konkan Open-Air Museum",
        detail:
          "Lush shaded campus recreating traditional village life and Konkan crafts for curious kids.",
      },
      {
        title: "Jaigad Fort & Lighthouse",
        detail:
          "Short coastal excursion offering broad views across the Shastri estuary.",
      },
    ],
    vegDining: [
      {
        name: "Bhau Joshi Bhojanalay",
        specialty: "Authentic vegetarian Konkani thali & ukadiche modak",
        note: "Beloved pure-veg institution near the temple approach.",
      },
      {
        name: "Abhishek Beach Resort Veg Kitchen",
        specialty: "Mild sabzis, dal-khichdi & South Indian tiffins",
        note: "Family-sized AC dining room overlooking the coast.",
      },
      {
        name: "MTDC Konkan Cafe",
        specialty: "Poha, thali peeth & fresh Alphonso seasonal drinks",
        note: "Steps from the beach entrance for easy midday breaks.",
      },
      {
        name: "Mehendale's Pure Veg Dining",
        specialty: "Sattvic home-style plates & Jain-compatible meals",
        note: "Early dinner availability suited for senior travelers.",
      },
    ],
  },
];

async function fetchDestinationFromApi(
  slug: string
): Promise<DestinationLookupResult | null> {
  try {
    const reqHeaders = await headers();
    const host =
      reqHeaders.get("x-forwarded-host") ??
      reqHeaders.get("host") ??
      "127.0.0.1:3000";
    const proto = reqHeaders.get("x-forwarded-proto") ?? "http";
    const url = `${proto}://${host}/api/destinations/${encodeURIComponent(slug)}?fallback=false`;

    const res = await fetch(url, { cache: "no-store" });
    if (res.status === 404) {
      return null;
    }
    if (!res.ok) {
      return null;
    }
    return (await res.json()) as DestinationLookupResult;
  } catch {
    return null;
  }
}

function buildDetailFromApi(
  lookup: DestinationLookupResult,
  curated?: DestinationDetail
): DestinationDetail {
  const rec = lookup.destination;
  const apiHighlights =
    rec.highlights.length > 0
      ? rec.highlights.map((spot) => ({
          title: spot.name,
          detail:
            spot.description ||
            `${spot.category} highlight in ${rec.name}.`,
          ...(spot.coordinates ? { coordinates: spot.coordinates } : {}),
        }))
      : curated?.familyHighlights ?? [];

  const apiDining: DiningSpot[] =
    rec.dining.length > 0
      ? rec.dining.map((spot) => ({
          name: spot.name,
          specialty:
            spot.kitchenType === "pure-veg"
              ? "Dedicated Pure-Veg Kitchen"
              : spot.kitchenType === "mixed-kitchen"
                ? "Mixed Kitchen (Confirm Veg Prep)"
                : spot.category,
          note:
            spot.description ||
            (spot.dietaryTags?.length
              ? `Dietary tags: ${spot.dietaryTags.join(", ")}`
              : `Dining venue in ${rec.name}.`),
        }))
      : curated?.vegDining ?? [];

  return {
    slug: rec.slug,
    name: rec.name,
    state: rec.state || curated?.state || "India",
    region: rec.region || curated?.region || "Destination",
    tagline:
      curated?.tagline ||
      rec.summary ||
      `Grounded travel guide for ${rec.name}.`,
    overview:
      curated?.overview ??
      (rec.summary ? [rec.summary] : [`Curated itinerary guide for ${rec.name}.`]),
    bestSeason: rec.bestTimeToVisit || curated?.bestSeason || "Oct – Mar",
    recommendedDays: curated?.recommendedDays ?? 3,
    recommendedGuests: curated?.recommendedGuests ?? 5,
    budgetEstimatePerPerson:
      rec.avgDailyCostPerPerson !== undefined
        ? `${rec.currency ?? "INR"} ${Math.round(rec.avgDailyCostPerPerson * 3).toLocaleString("en-IN")}`
        : curated?.budgetEstimatePerPerson ?? "₹11,500 – ₹15,500",
    accessSummary:
      curated?.accessSummary ||
      `${rec.region || rec.state || rec.country || "India"} (${rec.coordinates.lat.toFixed(2)}, ${rec.coordinates.lng.toFixed(2)})`,
    stayZones: curated?.stayZones ?? [`Central ${rec.name}`],
    defaultAmenities:
      rec.amenities.length > 0
        ? rec.amenities
        : curated?.defaultAmenities ?? ["Beachside", "Swimming Pool"],
    defaultDietary:
      rec.dietaryTags.length > 0
        ? rec.dietaryTags
        : curated?.defaultDietary ?? ["pure-veg"],
    familyHighlights: apiHighlights,
    vegDining: apiDining,
    kitchenType: rec.kitchenType,
    sourceLabel: lookup.source,
    coordinates: rec.coordinates,
  };
}

function ArrowRightIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </svg>
  );
}

export default async function DestinationDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const curated = DESTINATION_DETAILS.find((item) => item.slug === slug);
  const apiLookup = await fetchDestinationFromApi(slug);

  if (!apiLookup && !curated) {
    notFound();
  }

  const dest: DestinationDetail = apiLookup
    ? buildDetailFromApi(apiLookup, curated)
    : curated!;

  const destCoords = dest.coordinates ?? CURATED_COORDINATES[dest.slug];
  const [weather, routeSummary] = destCoords
    ? await Promise.all([
        getDestinationWeather(destCoords, {
          days: dest.recommendedDays,
          region: dest.region || dest.state,
        }),
        computeRouteSummary({
          originName: "Solapur",
          originCoords: { lat: 17.6599, lng: 75.9064 },
          destinationName: dest.name,
          destinationCoords: destCoords,
          stops: dest.familyHighlights.slice(0, 4).map((h) => ({
            name: h.title,
            coordinates: h.coordinates,
          })),
        }),
      ])
    : [null, null];

  const coordinateParams = new URLSearchParams({
    destination: dest.name,
    days: String(dest.recommendedDays),
    guests: String(dest.recommendedGuests),
    amenities: dest.defaultAmenities.join(","),
    dietary: dest.defaultDietary.join(","),
  });
  const coordinateHref = `/?${coordinateParams.toString()}`;

  return (
    <main className="min-h-[calc(100vh-11rem)] bg-ivory px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
      <div className="mx-auto max-w-7xl">
        {/* Breadcrumb */}
        <nav
          aria-label="Breadcrumb"
          className="flex flex-wrap items-center gap-2 text-xs font-medium text-ink-muted"
        >
          <Link href="/" className="transition-colors hover:text-ink">
            Home
          </Link>
          <span aria-hidden="true">/</span>
          <Link
            href="/destinations"
            className="transition-colors hover:text-ink"
          >
            Destinations
          </Link>
          <span aria-hidden="true">/</span>
          <span className="font-semibold text-ink">{dest.name}</span>
        </nav>

        {/* Hero Summary */}
        <section className="tw-surface-card mt-5 overflow-hidden rounded-2xl">
          <div className="relative h-56 w-full overflow-hidden rounded-t-2xl border-b border-border-warm bg-linen sm:h-72 lg:h-80">
            <img
              src={`/images/destinations/${dest.slug}.jpg`}
              alt={`${dest.name}, ${dest.state} — ${dest.region}`}
              className="h-full w-full rounded-t-2xl object-cover"
            />
            <div
              className="pointer-events-none absolute inset-0 bg-gradient-to-t from-espresso/50 via-espresso/10 to-transparent"
              aria-hidden="true"
            />
          </div>

          <div className="p-6 sm:p-8">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center rounded-full border border-border-warm bg-accent-soft px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-accent-ink">
                {dest.region}
              </span>
              <span className="inline-flex items-center rounded-full border border-border-warm bg-linen px-2.5 py-0.5 text-[11px] font-semibold text-ink-secondary">
                {dest.state}
              </span>
              {dest.kitchenType && (
                <span
                  className={
                    dest.kitchenType === "pure-veg"
                      ? "inline-flex items-center rounded-full border border-emerald-700/30 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-900"
                      : "inline-flex items-center rounded-full border border-amber-700/30 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900"
                  }
                >
                  {dest.kitchenType === "pure-veg"
                    ? "Pure-Veg Kitchen"
                    : "Mixed Kitchen"}
                </span>
              )}
            </div>

            <h1 className="mt-3 font-serif text-4xl font-semibold tracking-tight text-ink sm:text-5xl">
              {dest.name}
            </h1>
            <p className="mt-2 max-w-3xl text-base leading-relaxed text-ink-secondary sm:text-lg">
              {dest.tagline}
            </p>

            <div className="mt-6 grid grid-cols-1 gap-3 border-t border-border-warm pt-5 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-border-warm bg-ivory p-3.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                  Best Season
                </p>
                <p className="mt-1 text-sm font-semibold text-ink">
                  {dest.bestSeason}
                </p>
              </div>
              <div className="rounded-xl border border-border-warm bg-ivory p-3.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                  Ideal Duration
                </p>
                <p className="mt-1 text-sm font-semibold text-ink">
                  {dest.recommendedDays} Days / {dest.recommendedDays - 1} Nights
                </p>
              </div>
              <div className="rounded-xl border border-border-warm bg-ivory p-3.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                  Est. Budget / Guest
                </p>
                <p className="mt-1 text-sm font-semibold text-ink">
                  {dest.budgetEstimatePerPerson}
                </p>
              </div>
              <div className="rounded-xl border border-border-warm bg-ivory p-3.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                  Stay Zones
                </p>
                <p className="mt-1 truncate text-sm font-semibold text-ink">
                  {dest.stayZones[0]}
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Main Content + Right Sidebar */}
        <div className="mt-7 grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
          {/* LEFT MAIN COLUMN */}
          <div className="space-y-6 lg:col-span-8">
            {/* Overview */}
            <section className="tw-surface-card rounded-2xl p-6 sm:p-7">
              <h2 className="font-serif text-2xl font-semibold text-ink">
                Overview
              </h2>
              <div className="mt-3 space-y-3 text-sm leading-relaxed text-ink-secondary sm:text-[15px]">
                {dest.overview.map((paragraph, idx) => (
                  <p key={idx}>{paragraph}</p>
                ))}
              </div>
              <div className="mt-5 rounded-xl border border-border-warm bg-linen/55 px-4 py-3 text-xs leading-relaxed text-ink-secondary">
                <strong className="font-semibold text-ink">
                  Access &amp; Route:
                </strong>{" "}
                {dest.accessSummary}
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                {dest.stayZones.map((zone) => (
                  <span
                    key={zone}
                    className="rounded-full border border-border-warm bg-ivory px-3 py-1 text-xs font-medium text-ink-secondary"
                  >
                    Base zone: {zone}
                  </span>
                ))}
              </div>
              {weather && (
                <div className="mt-4 rounded-xl border border-border-warm bg-ivory p-3.5 text-xs">
                  <p className="font-semibold text-ink">Weather Outlook</p>
                  <p className="mt-1 leading-relaxed text-ink-secondary">
                    {weather.advisory}
                  </p>
                  {weather.days.length > 0 && (
                    <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
                      {weather.days.slice(0, 3).map((day) => (
                        <div
                          key={day.date}
                          className="rounded-lg border border-border-warm bg-surface px-2.5 py-2"
                        >
                          <p className="font-semibold text-ink">{day.date}</p>
                          <p className="text-[11px] text-ink-secondary">
                            {Math.round(day.minTempC)}–{Math.round(day.maxTempC)}
                            °C · {day.conditionLabel}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Route & Area Map */}
            <TripMap
              origin="Solapur"
              destination={dest.name}
              destinationCoordinates={destCoords}
              distanceKm={routeSummary?.distanceKm ?? null}
              durationMinutes={routeSummary?.durationMinutes ?? null}
              stops={dest.familyHighlights.map((h) => ({
                name: h.title,
                coordinates: h.coordinates,
              }))}
            />

            {/* Family Highlights */}
            <section className="tw-surface-card rounded-2xl p-6 sm:p-7">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-serif text-2xl font-semibold text-ink">
                  Family Highlights
                </h2>
                <span className="text-xs font-medium text-ink-muted">
                  Multi-generational friendly picks
                </span>
              </div>
              <div className="mt-4 grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                {dest.familyHighlights.map((item, idx) => (
                  <div
                    key={item.title}
                    className="overflow-hidden rounded-xl border border-border-warm bg-ivory/80 p-3.5"
                  >
                    <HighlightThumb
                      src={`/images/highlights/${dest.slug}-${idx + 1}.jpg`}
                      fallbackSrc={`/images/destinations/${dest.slug}.jpg`}
                      alt={`${item.title} in ${dest.name}`}
                    />
                    <div className="mt-3">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-accent-ink">
                        Highlight 0{idx + 1}
                      </span>
                      <h3 className="mt-1 text-sm font-semibold text-ink">
                        {item.title}
                      </h3>
                      <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
                        {item.detail}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Pure Veg & Dietary Dining */}
            <section className="tw-surface-card rounded-2xl p-6 sm:p-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-serif text-2xl font-semibold text-ink">
                    Vegetarian Dining
                  </h2>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    Shortlisted for vegetarian and Jain-friendly dining
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {dest.defaultDietary.map((diet) => (
                    <span
                      key={diet}
                      className="rounded-full border border-accent/25 bg-accent-soft px-2.5 py-0.5 text-[11px] font-semibold text-accent-ink"
                    >
                      {diet}
                    </span>
                  ))}
                </div>
              </div>

              <div className="mt-4 divide-y divide-border-warm rounded-xl border border-border-warm bg-ivory/70">
                {dest.vegDining.map((spot) => (
                  <div key={spot.name} className="p-4">
                    <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between">
                      <h3 className="text-sm font-semibold text-ink">
                        {spot.name}
                      </h3>
                      <span className="text-xs font-medium text-accent-ink">
                        {spot.specialty}
                      </span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                      {spot.note}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          </div>

          {/* RIGHT SIDEBAR: Trip Planning Summary */}
          <aside className="lg:sticky lg:top-24 lg:col-span-4">
            <section className="tw-surface-card rounded-2xl p-6">
              <div>
                <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-accent-ink">
                  Trip Snapshot
                </span>
                <h2 className="mt-1 font-serif text-xl font-semibold text-ink">
                  Plan your {dest.name} trip
                </h2>
              </div>

              <p className="mt-2 text-xs leading-relaxed text-ink-secondary">
                Start with a ready-to-edit travel brief for{" "}
                <strong className="font-semibold text-ink">{dest.name}</strong>{" "}
                covering stay zones, vegetarian dining, pacing, and route
                guidance.
              </p>

              <dl className="mt-5 space-y-3 border-t border-border-warm pt-4 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <dt className="font-medium text-ink-muted">Best season</dt>
                  <dd className="font-semibold text-ink">{dest.bestSeason}</dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="font-medium text-ink-muted">Suggested stay</dt>
                  <dd className="font-semibold text-ink">
                    {dest.recommendedDays} Days / {dest.recommendedDays - 1} Nights
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="font-medium text-ink-muted">Est. budget</dt>
                  <dd className="font-semibold text-ink">
                    {dest.budgetEstimatePerPerson} / guest
                  </dd>
                </div>
                <div className="flex items-start justify-between gap-3">
                  <dt className="font-medium text-ink-muted">Stay zones</dt>
                  <dd className="text-right font-semibold text-ink">
                    {dest.stayZones.slice(0, 2).join(", ")}
                  </dd>
                </div>
              </dl>

              <div className="mt-5 rounded-xl border border-border-warm bg-linen/55 p-3 text-[11px] text-ink-secondary">
                <p className="font-semibold text-ink">Prefilled trip brief</p>
                <p className="mt-1">
                  {dest.recommendedDays} days · {dest.recommendedGuests} guests ·{" "}
                  {dest.defaultAmenities.join(", ")} ·{" "}
                  {dest.defaultDietary.join(", ")}
                </p>
              </div>

              <div className="mt-5 space-y-2.5">
                <Link
                  href={coordinateHref}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-espresso px-4 py-3 text-sm font-semibold text-ivory shadow-sm transition-colors hover:bg-espresso-hover"
                >
                  <span>Plan Trip to {dest.name}</span>
                  <ArrowRightIcon />
                </Link>

                <Link
                  href="/destinations"
                  className="inline-flex w-full items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2.5 text-xs font-semibold text-ink transition-colors hover:bg-linen"
                >
                  Explore Other Destinations
                </Link>
              </div>
            </section>
          </aside>
        </div>
      </div>
    </main>
  );
}
