// Where a first job's shop door is on the map (or home, if it can't be found).
import { entranceOf, HOME_SPOT } from "@/lib/city/geo";
import type { FIRST_JOBS } from "@/lib/firstDay";

export const firstJobSpot = (job: (typeof FIRST_JOBS)[number]) => entranceOf(job.place) ?? HOME_SPOT;
