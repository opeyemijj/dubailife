"use client";

import { BuildTower } from "@/components/tower3d/BuildTower";
import ENG from "@/data/engagement/engagement.json";

const burj = ENG.landmarks.cities[0].landmarks[0];

export function BurjDemo() {
  return <BuildTower demo lm={{ city: "dubai", cityName: "Dubai", id: burj.id, name: burj.name, icon: burj.icon, look: burj.look }} stage={0} best={0} onClose={() => history.back()} />;
}
