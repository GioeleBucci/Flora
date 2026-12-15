import type { ParameterValues, SpeciesDefinition, SpeciesId } from './types';
import { sunflowerSpecies } from './species/sunflower';
import { tulipSpecies } from './species/tulip';
import { roseSpecies } from './species/rose';
import { orchidSpecies } from './species/orchid';
import { stargazerSpecies } from './species/stargazer';
import { chrysanthemumSpecies } from './species/chrysanthemum';

/**
 * Ordered registry of all six botanical species:
 * 0: Sunflower, 1: Tulip, 2: Rose, 3: Orchid, 4: Stargazer, 5: Chrysanthemum
 */
export const SPECIES_LIST: readonly SpeciesDefinition[] = [
  sunflowerSpecies,
  tulipSpecies,
  roseSpecies,
  orchidSpecies,
  stargazerSpecies,
  chrysanthemumSpecies,
];

export const DEFAULT_SPECIES_ID: SpeciesId = 'sunflower';

export function getSpeciesById(id: SpeciesId): SpeciesDefinition | undefined {
  return SPECIES_LIST.find((s) => s.id === id);
}

export function getSpeciesByNumericId(numericId: number): SpeciesDefinition | undefined {
  return SPECIES_LIST.find((s) => s.numericId === numericId);
}

export function getDefaultParams(species: SpeciesDefinition): ParameterValues {
  const params: ParameterValues = {};
  for (const def of species.parameters) {
    params[def.key] = def.default;
  }
  return params;
}
