import type { SpeciesId } from '../engine/types';

/**
 * 100% procedural minimal botanical lineart SVG icons (28x28 viewBox, clear background)
 * for the six flower species in Bouquet Mode.
 */
const SPECIES_SVG_INNER: Record<SpeciesId, string> = {
  // Sunflower: central disk with subtle spiral dots + 12 crisp radiating ray petals
  sunflower: `
    <circle cx="14" cy="14" r="4.1" />
    <circle cx="12.7" cy="13.2" r="0.45" fill="currentColor" stroke="none" />
    <circle cx="15.3" cy="13.2" r="0.45" fill="currentColor" stroke="none" />
    <circle cx="14" cy="15.3" r="0.45" fill="currentColor" stroke="none" />
    <path d="M14 3.2 C15.2 5.4 15.2 7.8 14 9.6 C12.8 7.8 12.8 5.4 14 3.2 Z" />
    <path d="M14 24.8 C15.2 22.6 15.2 20.2 14 18.4 C12.8 20.2 12.8 22.6 14 24.8 Z" />
    <path d="M3.2 14 C5.4 12.8 7.8 12.8 9.6 14 C7.8 15.2 5.4 15.2 3.2 14 Z" />
    <path d="M24.8 14 C22.6 12.8 20.2 12.8 18.4 14 C20.2 15.2 22.6 15.2 24.8 14 Z" />
    <path d="M6.4 6.4 C8.7 7.1 10.3 8.7 11 11 C8.7 10.3 7.1 8.7 6.4 6.4 Z" />
    <path d="M21.6 6.4 C20.9 8.7 19.3 10.3 17 11 C17.7 8.7 19.3 7.1 21.6 6.4 Z" />
    <path d="M6.4 21.6 C7.1 19.3 8.7 17.7 11 17 C10.3 19.3 8.7 20.9 6.4 21.6 Z" />
    <path d="M21.6 21.6 C19.3 20.9 17.7 19.3 17 17 C19.3 17.7 20.9 19.3 21.6 21.6 Z" />
  `,

  // Tulip: sculpted cup chalice with overlapping central and outer petals + graceful stem
  tulip: `
    <path d="M14 19.4 C9.6 19.4 7.4 16.4 7.6 11.2 L8.3 7.4 C10.5 8.6 11.8 10.4 12.3 12.4" />
    <path d="M14 19.4 C18.4 19.4 20.6 16.4 20.4 11.2 L19.7 7.4 C17.5 8.6 16.2 10.4 15.7 12.4" />
    <path d="M10.8 10.2 C11.4 7.4 12.6 5.4 14 4.3 C15.4 5.4 16.6 7.4 17.2 10.2" />
    <path d="M11.6 18.9 C11.2 15.2 11.8 11.8 14 9.5 C16.2 11.8 16.8 15.2 16.4 18.9" />
    <path d="M14 19.5 L14 24.8" />
    <path d="M14 23.4 C11.8 22.8 10.5 21.6 9.8 20.3" />
  `,

  // Rose: velvety spiral heart unfurling into broad layered outer petals
  rose: `
    <path d="M14.2 13.4 C13.2 12.6 12.4 13.7 13.3 14.8 C14.5 16.1 16.4 15.2 16.5 13.3 C16.6 10.9 14.1 9.6 11.8 10.7 C9.4 11.9 9.1 15.2 11.1 17.2 C13.4 19.4 17.6 18.8 19.2 15.8" />
    <path d="M10.4 8.5 C13.1 6.2 17.4 6.7 19.5 9.6 C21.2 12.1 21 15.9 18.9 18.3" />
    <path d="M7.8 12.6 C6.9 16.4 9.3 20.4 13.4 21.1 C17.1 21.7 20.4 19.6 21.4 16.4" />
    <path d="M7.6 12.5 C7.6 9.9 9.1 7.8 11.3 6.9" />
    <path d="M14 21.2 L14 24.8" />
  `,

  // Orchid: unmistakable Phalaenopsis dorsal sepal, broad lateral wings, lower sepals & 3-lobed labellum
  orchid: `
    <path d="M14 11.6 C12.1 9.2 12.2 5.4 14 3.8 C15.8 5.4 15.9 9.2 14 11.6 Z" />
    <path d="M12.5 13.2 C9.6 9.4 4.6 9.8 4.4 13.6 C4.3 16.6 8.6 17.2 11.9 14.8" />
    <path d="M15.5 13.2 C18.4 9.4 23.4 9.8 23.6 13.6 C23.7 16.6 19.4 17.2 16.1 14.8" />
    <path d="M12.2 15.4 C9.6 16.8 8.0 19.8 9.2 21.9 C10.8 21.8 12.6 19.4 13.2 16.8" />
    <path d="M15.8 15.4 C18.4 16.8 20.0 19.8 18.8 21.9 C17.2 21.8 15.4 19.4 14.8 16.8" />
    <path d="M14 13.4 C12.4 14.2 11.9 16.3 12.9 17.9 C13.4 18.7 13.8 19.8 14 21.2 C14.2 19.8 14.6 18.7 15.1 17.9 C16.1 16.3 15.6 14.2 14 13.4 Z" />
    <circle cx="14" cy="13.2" r="1.05" />
  `,

  // Stargazer: dramatic 6-pointed star lily tepals with slender central anthers
  stargazer: `
    <path d="M14 14 C12.5 10.6 12.6 6.4 14 3.4 C15.4 6.4 15.5 10.6 14 14 Z" />
    <path d="M14 14 C12.5 17.4 12.6 21.6 14 24.6 C15.4 21.6 15.5 17.4 14 14 Z" />
    <path d="M14 14 C10.6 13.3 7.0 11.4 4.8 8.7 C7.9 8.6 11.5 10.4 14 14 Z" />
    <path d="M14 14 C17.4 13.3 21.0 11.4 23.2 8.7 C20.1 8.6 16.5 10.4 14 14 Z" />
    <path d="M14 14 C10.6 14.7 7.0 16.6 4.8 19.3 C7.9 19.4 11.5 17.6 14 14 Z" />
    <path d="M14 14 C17.4 14.7 21.0 16.6 23.2 19.3 C20.1 19.4 16.5 17.6 14 14 Z" />
    <circle cx="14" cy="14" r="1.35" fill="currentColor" stroke="none" />
  `,

  // Chrysanthemum: lush radiating narrow quill-petal starburst around a delicate double core
  chrysanthemum: `
    <circle cx="14" cy="14" r="2.6" />
    <path d="M14 3.2 L14 9.8" />
    <path d="M14 18.2 L14 24.8" />
    <path d="M3.2 14 L9.8 14" />
    <path d="M18.2 14 L24.8 14" />
    <path d="M6.4 6.4 L11.1 11.1" />
    <path d="M21.6 6.4 L16.9 11.1" />
    <path d="M6.4 21.6 L11.1 16.9" />
    <path d="M21.6 21.6 L16.9 16.9" />
    <path d="M9.7 4.2 L12.3 10.2" />
    <path d="M18.3 4.2 L15.7 10.2" />
    <path d="M9.7 23.8 L12.3 17.8" />
    <path d="M18.3 23.8 L15.7 17.8" />
    <path d="M4.2 9.7 L10.2 12.3" />
    <path d="M23.8 9.7 L17.8 12.3" />
    <path d="M4.2 18.3 L10.2 15.7" />
    <path d="M23.8 18.3 L17.8 15.7" />
  `,
};

/**
 * Creates a crisp inline SVG lineart element for the given flower species.
 */
export function createSpeciesLineartIcon(speciesId: SpeciesId): SVGSVGElement {
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 28 28');
  svg.setAttribute('width', '26');
  svg.setAttribute('height', '26');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.3');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('bouquet-species-svg');
  svg.innerHTML = SPECIES_SVG_INNER[speciesId];
  return svg;
}
