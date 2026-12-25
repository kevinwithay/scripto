import {
  Brush,
  Car,
  Clapperboard,
  MapPin,
  Package,
  PawPrint,
  Shirt,
  User,
  Users,
  Volume2,
  Zap,
} from 'lucide-react';
import type { ProducerCategory } from '../../types';

export const CATEGORY_ICONS: Record<ProducerCategory, typeof User> = {
  cast: User,
  locations: MapPin,
  props: Package,
  wardrobe: Shirt,
  makeup: Brush,
  vehicles: Car,
  animals: PawPrint,
  extras: Users,
  stunts: Zap,
  vfx: Clapperboard,
  sound: Volume2,
};
