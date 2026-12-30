import { beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetSitemapNames } from '../../src/runtime/shared/sitemapName';
import { LAIOUTR_GROUP, toUpstreamConfig } from '../../src/runtime/shared/toUpstreamConfig';
import { resolveOptions } from '../../src/types';

const laioutrrc = {
  config: { trailingSlash: false },
  languages: {
    lng_de: { id: 'lng_de', code: 'de', name: 'German', fallbacks: [] },
    lng_fr: { id: 'lng_fr', code: 'fr', name: 'French', fallbacks: [] },
  },
  markets: {
    mkt_ch: {
      id: 'mkt_ch',
      slug: 'switzerland',
      name: 'Switzerland',
      currency: 'CHF',
      regionCodes: ['CH'],
      defaultDomainId: 'dom_ch_de',
      domains: {
        dom_ch_de: { id: 'dom_ch_de', host: 'shop.ch', languageId: 'lng_de' },
        dom_ch_fr: { id: 'dom_ch_fr', host: 'shop.ch', path: '/fr', languageId: 'lng_fr' },
      },
      studio: {},
    },
    mkt_de: {
      id: 'mkt_de',
      slug: 'germany',
      name: 'Germany',
      currency: 'EUR',
      regionCodes: ['DE'],
      defaultDomainId: 'dom_de_de',
      domains: { dom_de_de: { id: 'dom_de_de', host: 'shop.de', languageId: 'lng_de' } },
      studio: {},
    },
  },
  pages: {
    p_home: { id: 'p_home', type: 'core/home', path: '/', variants: {}, createdAt: '', updatedAt: '' },
    p_pdp: {
      id: 'p_pdp',
      type: 'ecommerce/product-detail-page',
      path: { de: '/produkte/:slug+', fr: '/produits/:slug+' },
      variants: {},
      createdAt: '',
      updatedAt: '',
    },
    p_404: { id: 'p_404', type: 'core/404', path: '/:catchall*', variants: {}, createdAt: '', updatedAt: '' },
  },
  apps: [],
};

// `dev` defaults to false so the shape under test is the one a deployment gets; the two cases that
// care about the difference pass it explicitly.
const nonBlankOf = (value: string | undefined) => (value !== undefined && value.trim() !== '' ? value : undefined);

const build = (overrides = {}, env: NodeJS.ProcessEnv = {}, dev = false) =>
  toUpstreamConfig({ laioutrrc: laioutrrc as never, options: resolveOptions(overrides), env, dev });

beforeEach(() => __resetSitemapNames());

describe('toUpstreamConfig — site', () => {
  it('never sets site.url so nuxt-site-config derives it per request', () => {
    expect(build().site).not.toHaveProperty('url');
  });

  it('derives trailingSlash from laioutrrc rather than asking for it', () => {
    expect(build().site.trailingSlash).toBe(false);
  });

  it('builds one multiTenancy entry per unique host, not per domain, preferring the market default domain', () => {
    const multiTenancy = build().site.multiTenancy;
    expect(multiTenancy).toHaveLength(2);

    const hosts = multiTenancy.map((entry) => entry.hosts);
    expect(hosts.flat()).toContain('shop.ch');
    expect(hosts.flat()).toContain('shop.de');

    // shop.ch carries two domains (root de, /fr); the root one is mkt_ch's default domain, so
    // that host's entry must resolve to 'de', not 'fr' — the second domain would otherwise be
    // unreachable, since nuxt-site-config matches multiTenancy by host alone.
    const chEntry = multiTenancy.find((entry) => entry.hosts.includes('shop.ch'));
    expect(chEntry).toBeDefined();
    expect(chEntry!.config.defaultLocale).toBe('de');
  });

  it('derives the dev host from the platform convention, stripping a www. prefix', () => {
    const entry = build().site.multiTenancy.find((candidate) => candidate.hosts.includes('shop.ch'));
    expect(entry).toBeDefined();
    expect(entry!.hosts).toContain('shop-ch.local.laioutr.tech');

    const rcWithWww = {
      ...laioutrrc,
      markets: {
        ...laioutrrc.markets,
        mkt_ch: {
          ...laioutrrc.markets.mkt_ch,
          domains: {
            dom_ch_de: { id: 'dom_ch_de', host: 'www.shop.ch', languageId: 'lng_de' },
          },
        },
      },
    };
    const wwwEntry = toUpstreamConfig({
      laioutrrc: rcWithWww as never,
      options: resolveOptions({}),
      env: {},
      dev: false,
    }).site.multiTenancy.find((candidate) => candidate.hosts.includes('www.shop.ch'));
    expect(wwwEntry).toBeDefined();
    expect(wwwEntry!.hosts).toContain('shop-ch.local.laioutr.tech');
  });

  it('resolves env from options first', () => {
    expect(build({ environment: 'staging' }, { VERCEL_ENV: 'production' }).site.env).toBe('staging');
  });

  it('falls back to NUXT_SITE_ENV, then VERCEL_ENV, then production', () => {
    expect(build({}, { NUXT_SITE_ENV: 'uat', VERCEL_ENV: 'production' }).site.env).toBe('uat');
    expect(build({}, { VERCEL_ENV: 'preview' }).site.env).toBe('preview');
    expect(build({}, {}).site.env).toBe('production');
  });

  it("without frontend-core's answer, takes production only from the Laioutr environment main, and never over VERCEL_ENV", () => {
    const inEnvironment = (environmentName: string, env: NodeJS.ProcessEnv = {}) =>
      toUpstreamConfig({
        laioutrrc: { ...laioutrrc, laioutr: { environmentName } } as never,
        options: resolveOptions({}),
        env,
        dev: false,
      }).site;
    expect(inEnvironment('main').env).toBe('production');
    expect(inEnvironment('main', { VERCEL_ENV: 'preview' }).env).toBe('preview');
    expect(inEnvironment('stage', { VERCEL_ENV: 'production' }).env).toBe('stage');
    expect(inEnvironment('stage').env).toBe('stage');
    expect(inEnvironment('production').env).toBe('staging');
    expect(inEnvironment('  ', { VERCEL_ENV: 'preview' }).env).toBe('preview');
  });

  it("takes frontend-core's production answer over the environment's name", () => {
    const answered = (environmentName: string | undefined, isProductionEnvironment: boolean, env: NodeJS.ProcessEnv = {}) =>
      toUpstreamConfig({
        laioutrrc: { ...laioutrrc, ...(environmentName === undefined ? {} : { laioutr: { environmentName } }) } as never,
        options: resolveOptions({}),
        env,
        dev: false,
        isProductionEnvironment,
      }).site.env;
    // A sales channel's own production, not named main.
    expect(answered('shop-ch', true)).toBe('production');
    // A preview deployment of a production stays a preview.
    expect(answered('shop-ch', true, { VERCEL_ENV: 'preview' })).toBe('preview');
    expect(answered('shop-ch', true, { VERCEL_ENV: 'production' })).toBe('production');
    expect(answered('main', false)).toBe('staging');
    expect(answered('stage', false, { VERCEL_ENV: 'production' })).toBe('stage');
    expect(answered('production', false)).toBe('staging');
    // No name: frontend-core counts it as main, so production.
    expect(answered(undefined, true)).toBe('production');
    expect(answered(undefined, false)).toBe('staging');
    expect(
      toUpstreamConfig({
        laioutrrc: laioutrrc as never,
        options: resolveOptions({}),
        env: { NUXT_SITE_ENV: 'uat' },
        dev: false,
        isProductionEnvironment: true,
      }).site.env
    ).toBe('uat');
  });

  it('never makes production of a deployment that was not production before', () => {
    const before = (env: NodeJS.ProcessEnv) =>
      nonBlankOf(env.NUXT_SITE_ENV) ?? nonBlankOf(env.NUXT_PUBLIC_SITE_ENV) ?? nonBlankOf(env.VERCEL_ENV) ?? 'production';
    for (const environmentName of [undefined, '', 'main', 'stage', 'production', 'shop-ch']) {
      for (const isProductionEnvironment of [undefined, true, false]) {
        for (const VERCEL_ENV of [undefined, '', 'production', 'preview', 'development']) {
          for (const NUXT_SITE_ENV of [undefined, '', 'uat', 'production']) {
            const env = { VERCEL_ENV, NUXT_SITE_ENV } as NodeJS.ProcessEnv;
            const after = toUpstreamConfig({
              laioutrrc: { ...laioutrrc, ...(environmentName === undefined ? {} : { laioutr: { environmentName } }) } as never,
              options: resolveOptions({}),
              env,
              dev: false,
              isProductionEnvironment,
            }).site.env;
            if (before(env) !== 'production')
              expect(after, JSON.stringify({ environmentName, isProductionEnvironment, env })).not.toBe('production');
          }
        }
      }
    }
  });

  it('lets an explicit environment and NUXT_SITE_ENV outrank the Laioutr environment', () => {
    const rc = { ...laioutrrc, laioutr: { environmentName: 'stage' } } as never;
    expect(toUpstreamConfig({ laioutrrc: rc, options: resolveOptions({ environment: 'production' }), env: {}, dev: false }).site.env).toBe(
      'production'
    );
    expect(toUpstreamConfig({ laioutrrc: rc, options: resolveOptions({}), env: { NUXT_SITE_ENV: 'uat' }, dev: false }).site.env).toBe(
      'uat'
    );
  });

  it('treats a blank NUXT_SITE_ENV as unset and falls through to VERCEL_ENV', () => {
    expect(build({}, { NUXT_SITE_ENV: '', VERCEL_ENV: 'preview' }).site.env).toBe('preview');
  });

  it('consults NUXT_PUBLIC_SITE_ENV between NUXT_SITE_ENV and VERCEL_ENV', () => {
    expect(build({}, { NUXT_PUBLIC_SITE_ENV: 'uat' }).site.env).toBe('uat');
    expect(build({}, { NUXT_PUBLIC_SITE_ENV: 'uat', VERCEL_ENV: 'production' }).site.env).toBe('uat');
  });

  it('leaves indexable unset on auto so env decides', () => {
    expect(build().site).not.toHaveProperty('indexable');
    expect(build({ indexable: 'never' }).site.indexable).toBe(false);
    expect(build({ indexable: 'always' }).site.indexable).toBe(true);
  });

  it('warns when indexable always is forced on a non-production deployment, naming the environment', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(build({ indexable: 'always', environment: 'preview' }).site.indexable).toBe(true);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"preview"'));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('indexable'));
    warn.mockRestore();
  });

  it('warns off a non-production environment that only the env variables named', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    build({ indexable: 'always' }, { VERCEL_ENV: 'preview' });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"preview"'));
    warn.mockRestore();
  });

  it('stays silent on the default configuration and on auto in a non-production environment', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    build();
    build({ indexable: 'auto' }, { VERCEL_ENV: 'preview' });
    build({ environment: 'staging' });
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('stays silent when indexable always lands on a production deployment', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    build({ indexable: 'always' });
    build({ indexable: 'always', environment: 'production' });
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('toUpstreamConfig — siteNameByHost', () => {
  it('names every host after its market when the project set no site name', () => {
    expect(build().siteNameByHost).toMatchObject({ 'shop.ch': 'Switzerland', 'shop.de': 'Germany' });
  });

  it('covers dev hosts too, so a local render resolves the same name as production', () => {
    expect(build().siteNameByHost).toMatchObject({
      'shop-ch.local.laioutr.tech': 'Switzerland',
      'shop-de.local.laioutr.tech': 'Germany',
    });
  });

  it('lets an explicit site name win over every market name', () => {
    const byHost = build({ siteName: 'Karls Shop' }).siteNameByHost;
    expect(new Set(Object.values(byHost))).toEqual(new Set(['Karls Shop']));
  });
});

describe('toUpstreamConfig — base site name', () => {
  it('names a host without a market entry after the first market, not after the package', () => {
    expect(build().site.name).toBe('Switzerland');
  });

  it('uses the explicit site name when the project set one', () => {
    expect(build({ siteName: 'Karls Shop' }).site.name).toBe('Karls Shop');
  });
});

describe('toUpstreamConfig — per-market settings', () => {
  const hostConfig = (config: ReturnType<typeof build>, host: string) =>
    config.site.multiTenancy.find((entry) => entry.hosts.includes(host))!.config;

  it("names a market's hosts after its own siteName, ahead of the project siteName", () => {
    const config = build({ siteName: 'Shop', markets: { mkt_de: { siteName: 'Germany Shop' } } });
    expect(hostConfig(config, 'shop.de').name).toBe('Germany Shop');
    expect(hostConfig(config, 'shop.ch').name).toBe('Shop');
    expect(config.siteNameByHost['shop.de']).toBe('Germany Shop');
  });

  it("gives every host the project organization as its identity, with the market's fields on top", () => {
    const config = build({
      structuredData: { organization: { legalName: 'Shop AG', email: 'info@shop.ch', sameAs: ['https://social.example/shop'] } },
      markets: { mkt_de: { structuredData: { organization: { email: 'info@shop.de', logo: '/logo-de.png' } } } },
    });
    expect(hostConfig(config, 'shop.ch').identity).toEqual({
      type: 'Organization',
      legalName: 'Shop AG',
      email: 'info@shop.ch',
      sameAs: ['https://social.example/shop'],
    });
    expect(hostConfig(config, 'shop.de').identity).toEqual({
      type: 'Organization',
      legalName: 'Shop AG',
      email: 'info@shop.de',
      logo: '/logo-de.png',
      sameAs: ['https://social.example/shop'],
    });
    expect(config.site.identity).toEqual(hostConfig(config, 'shop.ch').identity);
  });

  it('gives a market an organization of its own when the project has none', () => {
    const config = build({ markets: { mkt_de: { structuredData: { organization: { legalName: 'Shop GmbH' } } } } });
    expect(hostConfig(config, 'shop.de').identity).toEqual({ type: 'Organization', legalName: 'Shop GmbH' });
    expect(hostConfig(config, 'shop.ch').identity).toBeUndefined();
    expect(config.site.identity).toBeUndefined();
  });

  it('sets no identity when structured data is switched off', () => {
    const config = build({ structuredData: { enabled: false, organization: { legalName: 'Shop AG' } } });
    expect(hostConfig(config, 'shop.ch').identity).toBeUndefined();
    expect(config.site.identity).toBeUndefined();
  });

  it('warns about a market id the project does not have and ignores it', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const config = build({ siteName: 'Shop', markets: { mkt_gone: { siteName: 'Gone' } } });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('mkt_gone'));
    expect(Object.values(config.siteNameByHost)).not.toContain('Gone');
    warn.mockRestore();
  });
});

describe('toUpstreamConfig — sources', () => {
  it('emits one configured-pages source per locale', () => {
    const names = build()
      .sources.filter((s) => s.token === null)
      .map((s) => s.name);
    expect(names.sort()).toEqual(['pages-de', 'pages-fr']);
  });

  it('emits one source per dynamic page type per locale', () => {
    const names = build()
      .sources.filter((s) => s.token === 'ecommerce/product-detail-page')
      .map((s) => s.name);
    expect(names.sort()).toEqual(['ecommerce-product-detail-page-de', 'ecommerce-product-detail-page-fr']);
  });

  it('never emits a source for the catch-all page type', () => {
    expect(build().sources.some((s) => s.token === 'core/404')).toBe(false);
  });

  it('omits an excluded page type entirely', () => {
    const sources = build({ sitemap: { excludePageTypes: ['ecommerce/product-detail-page'] } }).sources;
    expect(sources.some((s) => s.token === 'ecommerce/product-detail-page')).toBe(false);
  });

  it('registers every source name in the sitemap config with chunking on', () => {
    const config = build();
    for (const source of config.sources) {
      expect(config.sitemap.sitemaps[source.name]).toEqual({ chunks: true, chunkSize: 50_000, includeAppSources: false });
    }
  });

  it('excludes app sources so laioutr param templates never leak in', () => {
    expect(build().sitemap.excludeAppSources).toBe(true);
  });

  it('disables the module output cache because its key is not host-aware', () => {
    expect(build().sitemap.cacheMaxAgeSeconds).toBe(0);
  });

  it('leaves the XSL stylesheet to the upstream default under nuxt dev', () => {
    // Absent rather than set: @nuxtjs/sitemap's own default is the value we want here, and `derived`
    // is the lowest-precedence layer in applyUpstreamConfig, so saying nothing is how it survives.
    expect(build({}, {}, true).sitemap).not.toHaveProperty('xsl');
  });

  it('disables the XSL stylesheet on a built deployment', () => {
    // The stylesheet renders a sitemap for a human; a deployed one is read by crawlers, which ignore
    // it. `false` also stops the module registering the /__sitemap__/style.xsl route at all.
    expect(build({}, {}, false).sitemap.xsl).toBe(false);
  });
});

describe('toUpstreamConfig — robots', () => {
  it('points at a relative sitemap so each host resolves its own', () => {
    expect(build().robots.sitemap).toEqual(['/sitemap_index.xml']);
  });

  it('disallows laioutr internals and appends project rules', () => {
    expect(build({ robots: { extraDisallow: ['/secret'] } }).robots.disallow).toEqual(['/api/', '/_laioutr/', '/secret']);
  });

  it('leaves both per-page robots signals to frontend-core', () => {
    expect(build().robots.metaTag).toBe(false);
    expect(build().robots.header).toBe(false);
  });

  it('hands custom groups to upstream with their AI-preference lines intact', () => {
    const groups = build({
      robots: { customGroups: [{ userAgent: ['Googlebot'], contentUsage: { 'train-ai': 'n' }, contentSignal: ['/members ai-train=no'] }] },
    }).robots.groups;
    expect(groups).toEqual([
      {
        userAgent: ['Googlebot'],
        allow: [],
        disallow: [],
        contentUsage: { 'train-ai': 'n' },
        contentSignal: ['/members ai-train=no'],
        [LAIOUTR_GROUP]: true,
      },
    ]);
  });
});
