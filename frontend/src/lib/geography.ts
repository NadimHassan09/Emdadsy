export interface CountryOption {
  code: string;
  name: string;
  /** Arabic display name, shown when the admin UI is in Arabic. */
  nameAr: string;
  cities: string[];
}

/**
 * Curated short list of countries we operate in. Selecting a country narrows
 * the city dropdown; "Other" falls back to a free-text input.
 * Syria comes first: the company operates in Syria.
 */
export const COUNTRIES: CountryOption[] = [
  {
    code: 'SY',
    name: 'Syria',
    nameAr: 'سوريا',
    cities: [
      'Damascus',
      'Rif Dimashq',
      'Aleppo',
      'Homs',
      'Hama',
      'Latakia',
      'Tartus',
      'Daraa',
      'As-Suwayda',
      'Quneitra',
      'Idlib',
      'Deir ez-Zor',
      'Raqqa',
      'Al-Hasakah',
      'Qamishli',
    ],
  },
  {
    code: 'SA',
    name: 'Saudi Arabia',
    nameAr: 'السعودية',
    cities: ['Riyadh', 'Jeddah', 'Dammam', 'Mecca', 'Medina', 'Khobar', 'Taif', 'Tabuk'],
  },
  {
    code: 'AE',
    name: 'United Arab Emirates',
    nameAr: 'الإمارات',
    cities: ['Dubai', 'Abu Dhabi', 'Sharjah', 'Ajman', 'Ras Al Khaimah', 'Fujairah'],
  },
  {
    code: 'EG',
    name: 'Egypt',
    nameAr: 'مصر',
    cities: ['Cairo', 'Alexandria', 'Giza', 'Suez', 'Port Said', 'Mansoura'],
  },
  {
    code: 'KW',
    name: 'Kuwait',
    nameAr: 'الكويت',
    cities: ['Kuwait City', 'Al Ahmadi', 'Hawalli'],
  },
  {
    code: 'BH',
    name: 'Bahrain',
    nameAr: 'البحرين',
    cities: ['Manama', 'Muharraq', 'Riffa'],
  },
  {
    code: 'OM',
    name: 'Oman',
    nameAr: 'عُمان',
    cities: ['Muscat', 'Salalah', 'Sohar'],
  },
  {
    code: 'QA',
    name: 'Qatar',
    nameAr: 'قطر',
    cities: ['Doha', 'Al Wakrah', 'Al Rayyan'],
  },
  {
    code: 'JO',
    name: 'Jordan',
    nameAr: 'الأردن',
    cities: ['Amman', 'Zarqa', 'Irbid', 'Aqaba'],
  },
  {
    code: 'US',
    name: 'United States',
    nameAr: 'الولايات المتحدة',
    cities: ['New York', 'Los Angeles', 'Chicago', 'Houston', 'Phoenix'],
  },
];

export const OTHER_COUNTRY = 'OTHER';

/** Country preselected on the add-warehouse form. */
export const DEFAULT_WAREHOUSE_COUNTRY = 'SY';
