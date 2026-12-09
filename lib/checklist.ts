/**
 * Events checklist: what to check while adding an event in a venue's CMS.
 * One entry per venue; items are shown in order, grouped under optional section headings.
 */
export interface ChecklistItem {
  text: string;
  /** Extra detail shown under the item (where to find it, an example…) */
  note?: string;
  /** Text to paste into the CMS, with a Copy button (HTML keeps bold / line breaks when pasted into the editor) */
  copy?: { html: string; text: string };
}
export interface ChecklistSection {
  /** The CMS tab this section is on (e.g. "Content", "Pricing") */
  tab?: string;
  title?: string;
  items: ChecklistItem[];
}
export interface VenueChecklist {
  id: string;
  venue: string;
  /** Where the event is added (e.g. "Webflow", "WordPress") */
  cms?: string;
  sections: ChecklistSection[];
}

export const CHECKLISTS: VenueChecklist[] = [
  {
    id: 'brooklyn-pacha',
    venue: 'Brooklyn Pacha',
    sections: [
      {
        tab: 'Content',
        title: 'Identity',
        items: [
          { text: 'FourVenues ID' },
          { text: 'URL slug', note: 'event-name-dd-mm-yyyy\nSynced after FourVenues ID is added, so don’t override' },
          { text: 'Event name', note: 'As per sent on the ticket\nSynced after FourVenues ID is added, so don’t override' },
          { text: 'Date', note: 'Keep it empty, will be synced after FourVenues ID is added' },
        ],
      },
      {
        tab: 'Content',
        title: 'Copy',
        items: [{ text: 'Description', note: 'Toggle override\nTake it from the sheet sent by marketing' }],
      },
      {
        tab: 'Content',
        title: 'Artwork',
        items: [{ text: 'Event image', note: 'Toggle override\nThe images should be compressed under 250kb and should be WebP' }],
      },
      {
        tab: 'Content',
        title: 'Lineup & residency',
        items: [{ text: 'Lineup', note: 'Add the artist' }],
      },
      {
        tab: 'Pricing',
        items: [
          {
            text: 'Info dialog',
            copy: {
              html:
                '<p><strong>Backstage Dancing VIP - Get closer to the action.</strong></p>' +
                '<p>Enjoy fast-track venue access before heading Backstage, with stage access, prime views across the dancefloor and a spot closer to the DJ.</p>' +
                '<p>________________</p>' +
                '<p><strong>Drinks Packages</strong><br>Includes 3 or 5 premium drinks, house beverages or waters in the price of the selected pack. Featuring Tequila, Vodka, Whisky, Gin, Rum, Soft drinks, Beers and Energy drinks.</p>',
              text:
                'Backstage Dancing VIP - Get closer to the action.\n\n' +
                'Enjoy fast-track venue access before heading Backstage, with stage access, prime views across the dancefloor and a spot closer to the DJ.\n\n' +
                '________________\n\n' +
                'Drinks Packages\n' +
                'Includes 3 or 5 premium drinks, house beverages or waters in the price of the selected pack. Featuring Tequila, Vodka, Whisky, Gin, Rum, Soft drinks, Beers and Energy drinks.',
            },
          },
        ],
      },
      {
        tab: 'Pricing',
        title: 'VIP',
        items: [{ text: 'VIP page link' }],
      },
      {
        tab: 'SEO',
        title: 'Search',
        items: [
          { text: 'Title', note: 'Event Name D MMM YY | Brooklyn Pacha\ne.g. LIQUID : LAB ft. KREAM 9 Apr 27 | Brooklyn Pacha' },
          {
            text: 'Description',
            note: 'D Month YYYY. then the SEO description\nWhole thing under 155 characters\nUse the description provided by marketing and ChatGPT to shorten\ne.g. 9 April 2027. KREAM brings the global LIQUID : LAB experience to Brooklyn Pacha on April 9. Book your tickets and secure Backstage access for the live show.',
          },
        ],
      },
    ],
  },
  {
    id: 'pacha-ny',
    venue: 'Pacha NY',
    sections: [
      { items: [{ text: 'Check if the artist is already present, if not, add the artist' }] },
      {
        title: 'To add artist',
        items: [{ text: 'Slug' }, { text: 'Name' }, { text: 'Image' }, { text: 'Description' }],
      },
      {
        title: 'To add event',
        items: [
          { text: 'external_id', note: 'FourVenues ID' },
          { text: 'name' },
          { text: 'slug' },
          { text: 'description', note: 'Use override' },
          {
            text: 'Popup Content',
            note: '**BACKSTAGE & DRINK PACKS** stays as it is, only the content below changes',
            copy: {
              html:
                '<p><strong>Backstage Dancing VIP - Get closer to the action.</strong></p>' +
                '<p>Enjoy fast-track venue access before heading Backstage, with stage access, prime views across the dancefloor and a spot closer to the DJ.</p>' +
                '<p>________________</p>' +
                '<p><strong>Drinks Packages</strong><br>Includes 3 or 5 premium drinks, house beverages or waters in the price of the selected pack. Featuring Tequila, Vodka, Whisky, Gin, Rum, Soft drinks, Beers and Energy drinks.</p>',
              text:
                'Backstage Dancing VIP - Get closer to the action.\n\n' +
                'Enjoy fast-track venue access before heading Backstage, with stage access, prime views across the dancefloor and a spot closer to the DJ.\n\n' +
                '________________\n\n' +
                'Drinks Packages\n' +
                'Includes 3 or 5 premium drinks, house beverages or waters in the price of the selected pack. Featuring Tequila, Vodka, Whisky, Gin, Rum, Soft drinks, Beers and Energy drinks.',
            },
          },
          { text: 'image_url', note: 'Use override' },
          {
            text: 'vip_zone_image_url',
            note: 'Use the same image from Brooklyn Pacha floorplan\nDONT CHECKMARK OVERRIDE, THIS DOESNT SYNC',
            copy: {
              html: 'https://pacha-production.s3.eu-west-1.amazonaws.com/e7618d1d-6334-48aa-8a4c-e3cf6fcc3a42/ac1fbb0d-80fd-4fc1-94c6-d0a85851f77b.webp',
              text: 'https://pacha-production.s3.eu-west-1.amazonaws.com/e7618d1d-6334-48aa-8a4c-e3cf6fcc3a42/ac1fbb0d-80fd-4fc1-94c6-d0a85851f77b.webp',
            },
          },
          { text: 'Artists' },
        ],
      },
      {
        title: 'Settings · Edit SEO',
        items: [
          { text: 'SEO Title', note: 'Event Name D MMM YY | Brooklyn Pacha\ne.g. LIQUID : LAB ft. KREAM 9 Apr 27 | Brooklyn Pacha' },
          {
            text: 'Meta Description',
            note: 'D Month YYYY. then the SEO description\nWhole thing under 155 characters\nUse the description provided by marketing and ChatGPT to shorten\ne.g. 9 April 2027. KREAM brings the global LIQUID : LAB experience to Brooklyn Pacha on April 9. Book your tickets and secure Backstage access for the live show.',
          },
        ],
      },
      {
        title: 'Open Graph (Social Sharing)',
        items: [
          { text: 'Check if the same is reflecting on Open Graph' },
          { text: 'If ever there is an artwork change, check if it changes on OG as well' },
        ],
      },
    ],
  },
];
