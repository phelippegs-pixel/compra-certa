import {
  Archive,
  Baby,
  Bath,
  Beef,
  Box,
  Carrot,
  Croissant,
  CupSoda,
  Home,
  Milk,
  Package,
  Refrigerator,
  Shirt,
  Snowflake,
  Sparkles,
  SprayCan,
  Utensils,
} from 'lucide-react';

export function CategoryIcon({
  iconKey,
  className = 'w-5 h-5',
}: {
  iconKey?: string;
  className?: string;
}) {
  switch (iconKey) {
    case 'carrot':
      return <Carrot className={className} />;
    case 'beef':
      return <Beef className={className} />;
    case 'milk':
      return <Milk className={className} />;
    case 'croissant':
      return <Croissant className={className} />;
    case 'package':
      return <Package className={className} />;
    case 'cup-soda':
      return <CupSoda className={className} />;
    case 'snowflake':
      return <Snowflake className={className} />;
    case 'spray-can':
      return <SprayCan className={className} />;
    case 'sparkles':
      return <Sparkles className={className} />;
    case 'baby':
      return <Baby className={className} />;
    case 'home':
      return <Home className={className} />;
    case 'refrigerator':
      return <Refrigerator className={className} />;
    case 'utensils':
      return <Utensils className={className} />;
    case 'archive':
      return <Archive className={className} />;
    case 'shirt':
      return <Shirt className={className} />;
    case 'bath':
      return <Bath className={className} />;
    default:
      return <Box className={className} />;
  }
}

export function getCategoryTint(iconKey?: string): string {
  switch (iconKey) {
    case 'carrot':
      return 'bg-orange-50 text-orange-700 dark:bg-orange-950/50 dark:text-orange-300';
    case 'beef':
      return 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300';
    case 'milk':
      return 'bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300';
    case 'croissant':
      return 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300';
    case 'cup-soda':
      return 'bg-cyan-50 text-cyan-700 dark:bg-cyan-950/50 dark:text-cyan-300';
    case 'snowflake':
      return 'bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300';
    case 'spray-can':
      return 'bg-teal-50 text-teal-700 dark:bg-teal-950/50 dark:text-teal-300';
    case 'sparkles':
      return 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300';
    case 'baby':
      return 'bg-pink-50 text-pink-700 dark:bg-pink-950/50 dark:text-pink-300';
    case 'home':
      return 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300';
    default:
      return 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300';
  }
}

export function ProductThumbnail({
  name,
  imageDataUrl,
  iconKey,
  size = 'md',
  className = '',
}: {
  name: string;
  imageDataUrl?: string;
  iconKey?: string;
  size?: 'sm' | 'md' | 'lg' | 'full';
  className?: string;
}) {
  const tint = getCategoryTint(iconKey);
  const sizeClass =
    size === 'sm'
      ? 'w-11 h-11 rounded-xl shrink-0'
      : size === 'md'
        ? 'w-14 h-14 rounded-2xl shrink-0'
        : size === 'lg'
          ? 'w-24 h-24 rounded-2xl shrink-0'
          : 'w-full h-36 rounded-xl';

  if (imageDataUrl) {
    return (
      <div className={`${sizeClass} overflow-hidden bg-slate-100 dark:bg-slate-800 ${className}`}>
        <img
          src={imageDataUrl}
          alt={name}
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover"
        />
      </div>
    );
  }

  return (
    <div
      className={`${sizeClass} ${tint} flex items-center justify-center ${className}`}
      aria-label={name}
    >
      <CategoryIcon
        iconKey={iconKey}
        className={size === 'sm' ? 'w-5 h-5' : size === 'full' ? 'w-10 h-10 opacity-85' : 'w-6 h-6'}
      />
    </div>
  );
}
