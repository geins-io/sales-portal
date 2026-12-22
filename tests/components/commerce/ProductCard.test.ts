import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
  assert,
} from 'vitest';
import type { PublicTenantConfig } from '#shared/types/tenant-config';
import { mountComponent } from '../../utils/component';
import ProductCard from '../../../app/components/shared/ProductCard.vue';
import { useTenant } from '../../../app/composables/useTenant';
import { mockIsCatalogMode } from '../../setup-components';
import { resolveProductPageType } from '../../../app/utils/product-page-type';

// Default to authenticated so wishlist/add-to-list buttons render. Individual
// tests can override by mutating `mockIsAuthenticated.value`.
import { ref } from 'vue';

// useTenant is mocked globally in setup-components.ts.
// Access the tenant ref to mutate features in individual tests.
const { tenant } = useTenant();

// `useTenant()` types `tenant` as nullable because the real composable fills it
// from useFetch. The setup-components mock always provides one, so assert it
// here once instead of reaching for `!` at each site.
function setFeatures(features: PublicTenantConfig['features']) {
  assert.isDefined(tenant.value);
  tenant.value.features = features;
}

const mockCanAccess = vi.fn<(featureName: string) => boolean>(() => true);

// The page type runs for real over the tenant's switch and the buyer's
// sign-in, so a guest case here is the rule production evaluates.
vi.mock('../../../app/composables/useFeatureAccess', () => ({
  useFeatureAccess: () => ({
    canAccess: mockCanAccess,
    pageTypeOf: (product: { configurable?: boolean }) =>
      resolveProductPageType(product, {
        authenticated: mockIsAuthenticated.value,
      }),
  }),
}));

const geinsImageStub = {
  template:
    '<div class="geins-image" :data-file-name="fileName" :data-url="url" :data-sizes="sizes" />',
  props: ['fileName', 'url', 'type', 'alt', 'loading', 'sizes', 'widths'],
};

const mockAddItem = vi.fn();

vi.mock('~/stores/cart', () => ({
  useCartStore: () => ({
    addItem: mockAddItem,
    isLoading: false,
  }),
}));

const mockToggle = vi.fn();
const mockIsFavorite = vi.fn(() => false);
const mockIsAuthenticated = ref(true);
const mockInCustomerSession = ref(false);

vi.mock('~/stores/auth', () => ({
  useAuthStore: () => ({
    get isAuthenticated() {
      return mockIsAuthenticated.value;
    },
    get inCustomerSession() {
      return mockInCustomerSession.value;
    },
  }),
}));

vi.mock('~/stores/favorites', () => ({
  useFavoritesStore: () => ({
    toggle: mockToggle,
    isFavorite: mockIsFavorite,
    items: [],
    count: 0,
    lists: [],
    favorites: null,
    productListIds: () => [],
    addItemToList: vi.fn(),
    removeItemFromList: vi.fn(),
    createList: vi.fn(),
  }),
}));

const stubs = {
  GeinsImage: geinsImageStub,
  SharedGeinsImage: geinsImageStub,
  PriceDisplay: {
    template: '<span class="price-display" />',
    props: ['price'],
  },
  SharedPriceDisplay: {
    template: '<span class="price-display" />',
    props: ['price'],
  },
  StockIndicator: {
    template: '<span class="stock-indicator" />',
    props: ['stock', 'size'],
  },
  SharedStockIndicator: {
    template: '<span class="stock-indicator" />',
    props: ['stock', 'size'],
  },
  QuantityInput: {
    template: '<div class="quantity-input" />',
    props: ['modelValue', 'min'],
  },
  SharedQuantityInput: {
    template: '<div class="quantity-input" />',
    props: ['modelValue', 'min'],
  },
  Button: {
    template:
      '<button v-bind="$attrs" :disabled="disabled" @click="$emit(\'click\', $event)"><slot /></button>',
    props: ['disabled', 'variant', 'size'],
    emits: ['click'],
  },
  UiButton: {
    template:
      '<button v-bind="$attrs" :disabled="disabled" @click="$emit(\'click\', $event)"><slot /></button>',
    props: ['disabled', 'variant', 'size'],
    emits: ['click'],
  },
};

function makeProduct(overrides: Record<string, unknown> = {}) {
  return {
    productId: 1,
    name: 'Test Product',
    alias: 'test-product',
    articleNumber: 'ART-001',
    categoryId: 1,
    weight: 500,
    supplierId: 1,
    canonicalUrl: '/products/test-product',
    brand: { brandId: 1, name: 'Test Brand' },
    unitPrice: {
      sellingPriceIncVat: 199,
      sellingPriceIncVatFormatted: '199,00 kr',
      isDiscounted: false,
    },
    totalStock: { inStock: 10, oversellable: 0, totalStock: 10, static: 0 },
    productImages: [{ fileName: 'product-1.jpg', isPrimary: true, url: '' }],
    skus: [{ skuId: 101, name: 'Default', stock: { totalStock: 10 } }],
    ...overrides,
  };
}

describe('ProductCard', () => {
  beforeEach(() => {
    mockAddItem.mockReset();
    mockToggle.mockReset();
    mockIsFavorite.mockReset().mockReturnValue(false);
  });

  it('renders product name', () => {
    const wrapper = mountComponent(ProductCard, {
      props: { product: makeProduct() },
      global: { stubs },
    });
    expect(wrapper.text()).toContain('Test Product');
  });

  it('renders article number', () => {
    const wrapper = mountComponent(ProductCard, {
      props: { product: makeProduct() },
      global: { stubs },
    });
    expect(wrapper.find('[data-testid="article-number"]').exists()).toBe(true);
    // $t mock returns the key, so check the key is rendered
    expect(wrapper.find('[data-testid="article-number"]').text()).toContain(
      'product.article_number',
    );
  });

  it('renders the stock indicator below the title', () => {
    const wrapper = mountComponent(ProductCard, {
      props: { product: makeProduct() },
      global: { stubs },
    });
    expect(wrapper.find('.stock-indicator').exists()).toBe(true);
  });

  it('renders GeinsImage with first product image', () => {
    const wrapper = mountComponent(ProductCard, {
      props: { product: makeProduct() },
      global: { stubs },
    });
    expect(wrapper.find('.geins-image').exists()).toBe(true);
  });

  it('gives the first image its library url and the grid card width', () => {
    const wrapper = mountComponent(ProductCard, {
      props: {
        product: makeProduct({
          productImages: [
            {
              fileName: 'a.jpg',
              url: 'https://cdn.example.test/acme/products/a.jpg',
            },
            {
              fileName: 'b.jpg',
              url: 'https://cdn.example.test/acme/products/b.jpg',
            },
          ],
        }),
      },
      global: { stubs },
    });
    const image = wrapper.find('.geins-image');

    expect(image.attributes('data-file-name')).toBe('a.jpg');
    expect(image.attributes('data-url')).toBe(
      'https://cdn.example.test/acme/products/a.jpg',
    );
    expect(image.attributes('data-sizes')).toBe(
      '(min-width: 1440px) 282px, (min-width: 1024px) 20vw, (min-width: 768px) 28vw, 38vw',
    );
  });

  it('renders PriceDisplay with unitPrice', () => {
    const wrapper = mountComponent(ProductCard, {
      props: { product: makeProduct() },
      global: { stubs },
    });
    expect(wrapper.find('.price-display').exists()).toBe(true);
  });

  it('does not render the stock indicator when totalStock is missing', () => {
    const wrapper = mountComponent(ProductCard, {
      props: { product: makeProduct({ totalStock: undefined }) },
      global: { stubs },
    });
    expect(wrapper.find('.stock-indicator').exists()).toBe(false);
  });

  it('only wraps image and title in NuxtLink, not the entire card', () => {
    const wrapper = mountComponent(ProductCard, {
      props: { product: makeProduct() },
      global: { stubs },
    });
    // The root element should be a div, not a link
    expect(wrapper.element.tagName).toBe('DIV');
    // There should be links for image and title
    const links = wrapper.findAll('a');
    expect(links.length).toBe(2);
    // Both should point to the product URL (localePath mock prepends /se/en/)
    links.forEach((link) => {
      expect(link.attributes('href')).toBe('/se/en/p/products/test-product');
    });
  });

  it('renders QuantityInput', () => {
    const wrapper = mountComponent(ProductCard, {
      props: { product: makeProduct() },
      global: { stubs },
    });
    expect(wrapper.find('.quantity-input').exists()).toBe(true);
  });

  it('renders add-to-cart button', () => {
    const wrapper = mountComponent(ProductCard, {
      props: { product: makeProduct() },
      global: { stubs },
    });
    const button = wrapper.find('[data-testid="add-to-cart-button"]');
    expect(button.exists()).toBe(true);
    expect(button.text()).toContain('cart.add_to_cart');
  });

  it('calls addItem on cart store when add-to-cart is clicked', async () => {
    mockAddItem.mockResolvedValue(undefined);
    const wrapper = mountComponent(ProductCard, {
      props: { product: makeProduct() },
      global: { stubs },
    });
    const addToCartButton = wrapper.find('[data-testid="add-to-cart-button"]');
    expect(addToCartButton.exists()).toBe(true);
    await addToCartButton.trigger('click');
    expect(mockAddItem).toHaveBeenCalledWith(101, 1);
  });

  it('disables add-to-cart button when no skus available', () => {
    const wrapper = mountComponent(ProductCard, {
      props: { product: makeProduct({ skus: [] }) },
      global: { stubs },
    });
    const addToCartButton = wrapper.find('[data-testid="add-to-cart-button"]');
    expect(addToCartButton.attributes('disabled')).toBeDefined();
  });

  it('renders wishlist button when feature is enabled', () => {
    setFeatures({ wishlist: { enabled: true } });
    const wrapper = mountComponent(ProductCard, {
      props: { product: makeProduct() },
      global: { stubs },
    });
    expect(wrapper.find('[data-testid="wishlist-button"]').exists()).toBe(true);
  });

  it('applies grid variant by default', () => {
    const wrapper = mountComponent(ProductCard, {
      props: { product: makeProduct() },
      global: { stubs },
    });
    expect(wrapper.find('.flex-col').exists()).toBe(true);
  });

  it('applies list variant when specified', () => {
    const wrapper = mountComponent(ProductCard, {
      props: { product: makeProduct(), variant: 'list' },
      global: { stubs },
    });
    expect(wrapper.find('[data-testid="product-card"]').classes()).toContain(
      'md:flex-row',
    );
  });

  it('handles missing totalStock gracefully', () => {
    const wrapper = mountComponent(ProductCard, {
      props: { product: makeProduct({ totalStock: undefined }) },
      global: { stubs },
    });
    expect(wrapper.find('.stock-indicator').exists()).toBe(false);
  });

  it('handles missing article number gracefully', () => {
    const wrapper = mountComponent(ProductCard, {
      props: { product: makeProduct({ articleNumber: undefined }) },
      global: { stubs },
    });
    expect(wrapper.find('[data-testid="article-number"]').exists()).toBe(false);
  });

  it('handles missing images gracefully', () => {
    const wrapper = mountComponent(ProductCard, {
      props: { product: makeProduct({ productImages: [] }) },
      global: { stubs },
    });
    expect(wrapper.find('.geins-image').exists()).toBe(false);
  });

  describe('campaign badges', () => {
    it('shows visible campaigns as badges', () => {
      const wrapper = mountComponent(ProductCard, {
        props: {
          product: makeProduct({
            discountCampaigns: [{ name: 'Summer Sale', hideTitle: false }],
          }),
        },
        global: { stubs },
      });
      const badges = wrapper.findAll('[data-testid="campaign-badge"]');
      expect(badges.length).toBe(1);
      expect(badges[0]?.text()).toBe('Summer Sale');
    });

    it('hides campaigns with hideTitle true', () => {
      const wrapper = mountComponent(ProductCard, {
        props: {
          product: makeProduct({
            discountCampaigns: [{ name: 'Secret', hideTitle: true }],
          }),
        },
        global: { stubs },
      });
      expect(wrapper.findAll('[data-testid="campaign-badge"]').length).toBe(0);
    });

    it('shows multiple campaigns stacked', () => {
      const wrapper = mountComponent(ProductCard, {
        props: {
          product: makeProduct({
            discountCampaigns: [
              { name: 'Sale A', hideTitle: false },
              { name: 'Sale B', hideTitle: false },
            ],
          }),
        },
        global: { stubs },
      });
      expect(wrapper.findAll('[data-testid="campaign-badge"]').length).toBe(2);
    });

    it('shows no badge container when no campaigns', () => {
      const wrapper = mountComponent(ProductCard, {
        props: {
          product: makeProduct({ discountCampaigns: [] }),
        },
        global: { stubs },
      });
      expect(wrapper.findAll('[data-testid="campaign-badge"]').length).toBe(0);
    });

    it('shows badges in list variant', () => {
      const wrapper = mountComponent(ProductCard, {
        props: {
          product: makeProduct({
            discountCampaigns: [{ name: 'List Sale', hideTitle: false }],
          }),
          variant: 'list',
        },
        global: { stubs },
      });
      const badges = wrapper.findAll('[data-testid="campaign-badge"]');
      expect(badges.length).toBe(1);
      expect(badges[0]?.text()).toBe('List Sale');
    });
  });

  describe('wishlist', () => {
    afterEach(() => {
      setFeatures({});
    });

    it('hides wishlist button when feature is disabled', () => {
      setFeatures({});
      const wrapper = mountComponent(ProductCard, {
        props: { product: makeProduct() },
        global: { stubs },
      });
      expect(wrapper.find('[data-testid="wishlist-button"]').exists()).toBe(
        false,
      );
    });

    it('hides wishlist button for unauthenticated users even when feature is enabled', () => {
      setFeatures({ wishlist: { enabled: true } });
      mockIsAuthenticated.value = false;
      const wrapper = mountComponent(ProductCard, {
        props: { product: makeProduct() },
        global: { stubs },
      });
      expect(wrapper.find('[data-testid="wishlist-button"]').exists()).toBe(
        false,
      );
      mockIsAuthenticated.value = true;
    });

    it('shows wishlist button when feature is enabled', () => {
      setFeatures({ wishlist: { enabled: true } });
      const wrapper = mountComponent(ProductCard, {
        props: { product: makeProduct() },
        global: { stubs },
      });
      expect(wrapper.find('[data-testid="wishlist-button"]').exists()).toBe(
        true,
      );
    });

    it('does not toggle favorites on click (opens picker dialog instead)', async () => {
      setFeatures({ wishlist: { enabled: true } });
      const wrapper = mountComponent(ProductCard, {
        props: { product: makeProduct({ alias: 'my-product' }) },
        global: { stubs },
      });
      await wrapper.find('[data-testid="wishlist-button"]').trigger('click');
      // Star button now opens the AddToListDialog rather than calling the
      // single-list `toggle` action. The dialog has its own test file.
      expect(mockToggle).not.toHaveBeenCalled();
    });

    it('shows filled star when product is a favorite', () => {
      setFeatures({ wishlist: { enabled: true } });
      mockIsFavorite.mockReturnValue(true);
      const wrapper = mountComponent(ProductCard, {
        props: { product: makeProduct() },
        global: { stubs },
      });
      const button = wrapper.find('[data-testid="wishlist-button"]');
      expect(button.attributes('data-favorited')).toBe('true');
    });

    it('shows unfilled star when product is not a favorite', () => {
      setFeatures({ wishlist: { enabled: true } });
      mockIsFavorite.mockReturnValue(false);
      const wrapper = mountComponent(ProductCard, {
        props: { product: makeProduct() },
        global: { stubs },
      });
      const button = wrapper.find('[data-testid="wishlist-button"]');
      expect(button.attributes('data-favorited')).toBe('false');
    });
  });

  // A rep working for a customer keeps no lists or favourites, so no card
  // offers the star or its list dialog. A rep at its own company is a buyer.
  describe('the star per reader', () => {
    beforeEach(() => {
      setFeatures({ wishlist: { enabled: true } });
    });

    afterEach(() => {
      setFeatures({});
      mockInCustomerSession.value = false;
    });

    const mountCard = (variant: 'grid' | 'list') =>
      mountComponent(ProductCard, {
        props: { product: makeProduct(), variant },
        global: { stubs },
      });

    it.each(['grid', 'list'] as const)(
      'offers a buyer the star and its dialog in the %s layout',
      (variant) => {
        const wrapper = mountCard(variant);

        expect(wrapper.find('[data-testid="wishlist-button"]').exists()).toBe(
          true,
        );
        expect(
          wrapper.findComponent({ name: 'AddToListDialog' }).exists(),
        ).toBe(true);
      },
    );

    it.each(['grid', 'list'] as const)(
      'offers a rep in a customer session neither in the %s layout',
      (variant) => {
        mockInCustomerSession.value = true;

        const wrapper = mountCard(variant);

        expect(wrapper.find('[data-testid="wishlist-button"]').exists()).toBe(
          false,
        );
        expect(
          wrapper.findComponent({ name: 'AddToListDialog' }).exists(),
        ).toBe(false);
      },
    );
  });

  describe('feature flags', () => {
    afterEach(() => {
      setFeatures({});
      mockCanAccess.mockReturnValue(true);
    });

    it('shows add-to-cart when pricing is not configured', () => {
      setFeatures({});
      const wrapper = mountComponent(ProductCard, {
        props: { product: makeProduct() },
        global: { stubs },
      });
      expect(wrapper.find('[data-testid="add-to-cart-button"]').exists()).toBe(
        true,
      );
    });

    it('hides add-to-cart when pricing is restricted', () => {
      setFeatures({ priceVisibility: { enabled: true } });
      mockCanAccess.mockReturnValue(false);
      const wrapper = mountComponent(ProductCard, {
        props: { product: makeProduct() },
        global: { stubs },
      });
      expect(wrapper.find('[data-testid="add-to-cart-button"]').exists()).toBe(
        false,
      );
    });

    it('shows add-to-cart when pricing is accessible', () => {
      setFeatures({ priceVisibility: { enabled: true } });
      mockCanAccess.mockReturnValue(true);
      const wrapper = mountComponent(ProductCard, {
        props: { product: makeProduct() },
        global: { stubs },
      });
      expect(wrapper.find('[data-testid="add-to-cart-button"]').exists()).toBe(
        true,
      );
    });
  });

  // The brief shape carries a formatted price string from its caller, so the
  // card has to ask the same question PriceDisplay asks for the full shape.
  describe('price visibility', () => {
    afterEach(() => {
      setFeatures({});
      mockCanAccess.mockReturnValue(true);
    });

    const brief = {
      name: 'Arbetsbord',
      alias: 'arbetsbord',
      price: '3 200 kr',
    };
    const briefOnSale = { ...brief, salePrice: '2 400 kr' };
    // The real PriceDisplay, so the full shape's own gate is what is tested.
    const realPriceStubs = Object.fromEntries(
      Object.entries(stubs).filter(([name]) => !name.endsWith('PriceDisplay')),
    );

    const hidden = {
      'disabled for everyone': () =>
        setFeatures({
          priceVisibility: { enabled: false, access: 'authenticated' },
        }),
      'closed to this buyer': () => {
        setFeatures({ priceVisibility: { enabled: true } });
        mockCanAccess.mockImplementation(
          (feature) => feature !== 'priceVisibility',
        );
      },
    };

    describe.each(Object.entries(hidden))('when prices are %s', (_, hide) => {
      it.each(['grid', 'list'] as const)(
        'shows no amount on the brief shape in the %s variant',
        (variant) => {
          hide();
          const wrapper = mountComponent(ProductCard, {
            props: { product: briefOnSale, variant },
            global: { stubs },
          });
          expect(wrapper.find('[data-testid="sale-price"]').exists()).toBe(
            false,
          );
          expect(wrapper.find('[data-testid="original-price"]').exists()).toBe(
            false,
          );
          expect(wrapper.text()).not.toContain('2 400 kr');
          expect(wrapper.text()).not.toContain('3 200 kr');
        },
      );

      it('shows no amount on a brief shape without a sale price', () => {
        hide();
        const wrapper = mountComponent(ProductCard, {
          props: { product: brief },
          global: { stubs },
        });
        expect(wrapper.find('[data-testid="price"]').exists()).toBe(false);
        expect(wrapper.text()).not.toContain('3 200 kr');
      });

      it.each(['grid', 'list'] as const)(
        'shows no amount on the full shape in the %s variant',
        (variant) => {
          hide();
          const wrapper = mountComponent(ProductCard, {
            props: { product: makeProduct(), variant },
            global: { stubs: realPriceStubs },
          });
          expect(wrapper.find('[data-testid="card-price"]').exists()).toBe(
            false,
          );
          expect(wrapper.text()).not.toContain('199,00 kr');
        },
      );
    });

    it('shows the price on the brief shape where prices are shown', () => {
      setFeatures({ priceVisibility: { enabled: true } });
      const wrapper = mountComponent(ProductCard, {
        props: { product: brief },
        global: { stubs },
      });
      expect(wrapper.find('[data-testid="price"]').text()).toBe('3 200 kr');
    });

    it('shows the sale and original price on the brief shape where prices are shown', () => {
      setFeatures({ priceVisibility: { enabled: true } });
      const wrapper = mountComponent(ProductCard, {
        props: { product: briefOnSale },
        global: { stubs },
      });
      expect(wrapper.find('[data-testid="sale-price"]').text()).toBe(
        '2 400 kr',
      );
      expect(wrapper.find('[data-testid="original-price"]').text()).toBe(
        '3 200 kr',
      );
    });

    it('shows the full shape price where prices are shown', () => {
      setFeatures({ priceVisibility: { enabled: true } });
      const wrapper = mountComponent(ProductCard, {
        props: { product: makeProduct() },
        global: { stubs: realPriceStubs },
      });
      expect(wrapper.find('[data-testid="card-price"]').text()).toBe(
        '199,00 kr',
      );
    });
  });

  // A configurable product cannot be bought without a configuration, and a
  // plain add of one is accepted upstream as a bare line at catalogue price.
  describe('configurable product', () => {
    afterEach(() => {
      mockCanAccess.mockReset().mockReturnValue(true);
      mockIsAuthenticated.value = true;
    });

    const configurable = () => makeProduct({ configurable: true });

    it.each(['grid', 'list'] as const)(
      'offers "Konfigurera produkt" linking to the product page in the %s variant',
      (variant) => {
        const wrapper = mountComponent(ProductCard, {
          props: { product: configurable(), variant },
          global: { stubs },
        });
        const link = wrapper.find('[data-testid="configure-product-link"]');
        expect(link.exists()).toBe(true);
        expect(link.element.tagName).toBe('A');
        expect(link.attributes('href')).toBe('/se/en/p/products/test-product');
        expect(link.text()).toContain('configurator.configure_product');
      },
    );

    it.each(['grid', 'list'] as const)(
      'renders no quantity input and no add-to-cart in the %s variant',
      (variant) => {
        const wrapper = mountComponent(ProductCard, {
          props: { product: configurable(), variant },
          global: { stubs },
        });
        expect(wrapper.find('.quantity-input').exists()).toBe(false);
        expect(
          wrapper.find('[data-testid="add-to-cart-button"]').exists(),
        ).toBe(false);
      },
    );

    // Configuring needs sign-in, and a plain add would be a bare line at
    // catalogue price; the card stays a link to the product page.
    describe('for a guest', () => {
      beforeEach(() => {
        mockIsAuthenticated.value = false;
      });

      it.each(['grid', 'list'] as const)(
        'shows no button and no price in the %s variant, whatever orderPlacement and priceVisibility grant',
        (variant) => {
          const wrapper = mountComponent(ProductCard, {
            props: { product: configurable(), variant },
            global: { stubs },
          });
          expect(mockCanAccess('orderPlacement')).toBe(true);
          expect(mockCanAccess('priceVisibility')).toBe(true);
          expect(
            wrapper.find('[data-testid="configure-product-link"]').exists(),
          ).toBe(false);
          expect(
            wrapper.find('[data-testid="add-to-cart-button"]').exists(),
          ).toBe(false);
          expect(wrapper.find('.quantity-input').exists()).toBe(false);
          expect(wrapper.find('.price-display').exists()).toBe(false);
          const links = wrapper.findAll('a');
          expect(links.length).toBe(2);
          links.forEach((link) => {
            expect(link.attributes('href')).toBe(
              '/se/en/p/products/test-product',
            );
          });
        },
      );

      it('shows no price on the brief card shape', () => {
        const wrapper = mountComponent(ProductCard, {
          props: {
            product: {
              name: 'Arbetsbord',
              alias: 'arbetsbord-pro',
              price: '3 200 kr',
              configurable: true,
            },
          },
          global: { stubs },
        });
        expect(wrapper.find('[data-testid="price"]').exists()).toBe(false);
        expect(wrapper.text()).not.toContain('3 200 kr');
        expect(
          wrapper.find('[data-testid="add-to-cart-button"]').exists(),
        ).toBe(false);
      });

      it.each(['grid', 'list'] as const)(
        'leaves an ordinary product addable in the %s variant',
        (variant) => {
          const wrapper = mountComponent(ProductCard, {
            props: { product: makeProduct(), variant },
            global: { stubs },
          });
          expect(
            wrapper.find('[data-testid="add-to-cart-button"]').exists(),
          ).toBe(true);
          expect(wrapper.find('.price-display').exists()).toBe(true);
        },
      );
    });

    it('offers nothing to buy where purchase is not allowed', () => {
      mockIsCatalogMode.value = true;
      try {
        const wrapper = mountComponent(ProductCard, {
          props: { product: configurable() },
          global: { stubs },
        });
        expect(
          wrapper.find('[data-testid="configure-product-link"]').exists(),
        ).toBe(false);
        expect(
          wrapper.find('[data-testid="add-to-cart-button"]').exists(),
        ).toBe(false);
        // The product itself stays reachable: image and title still link to
        // its page, which is where the configurator is.
        expect(wrapper.text()).toContain('Test Product');
        const links = wrapper.findAll('a');
        expect(links.length).toBe(2);
        links.forEach((link) => {
          expect(link.attributes('href')).toBe(
            '/se/en/p/products/test-product',
          );
        });
      } finally {
        mockIsCatalogMode.value = false;
      }
    });

    it.each(['grid', 'list'] as const)(
      'leaves an ordinary product unchanged in the %s variant',
      (variant) => {
        const wrapper = mountComponent(ProductCard, {
          props: { product: makeProduct(), variant },
          global: { stubs },
        });
        expect(
          wrapper.find('[data-testid="configure-product-link"]').exists(),
        ).toBe(false);
        expect(
          wrapper.find('[data-testid="add-to-cart-button"]').exists(),
        ).toBe(true);
        expect(wrapper.find('.quantity-input').exists()).toBe(true);
      },
    );

    it('reads the flag as true only, as the page does', () => {
      const wrapper = mountComponent(ProductCard, {
        props: { product: makeProduct({ configurable: 'true' }) },
        global: { stubs },
      });
      expect(
        wrapper.find('[data-testid="configure-product-link"]').exists(),
      ).toBe(false);
    });

    it('offers the link on the brief card shape too', () => {
      const wrapper = mountComponent(ProductCard, {
        props: {
          product: {
            name: 'Arbetsbord',
            alias: 'arbetsbord-pro',
            price: '3 200 kr',
            configurable: true,
          },
        },
        global: { stubs },
      });
      const link = wrapper.find('[data-testid="configure-product-link"]');
      expect(link.attributes('href')).toBe('/se/en/p/arbetsbord-pro');
      expect(wrapper.find('[data-testid="add-to-cart-button"]').exists()).toBe(
        false,
      );
    });

    // The card shows the price Geins answers, as for any product, so it says
    // what the product page it links to says.
    describe('price', () => {
      afterEach(() => {
        setFeatures({});
      });

      function hidePrices() {
        setFeatures({ priceVisibility: { enabled: true } });
        mockCanAccess.mockImplementation(
          (feature) => feature !== 'priceVisibility',
        );
      }

      // The real PriceDisplay, so a price of 0 is what it renders.
      const realPriceStubs = Object.fromEntries(
        Object.entries(stubs).filter(
          ([name]) => !name.endsWith('PriceDisplay'),
        ),
      );

      const brief = (configurable: boolean) => ({
        name: 'Arbetsbord',
        alias: 'arbetsbord-pro',
        price: '3 200 kr',
        configurable,
      });

      it.each(['grid', 'list'] as const)(
        'shows the Geins price in the %s variant',
        (variant) => {
          const wrapper = mountComponent(ProductCard, {
            props: { product: configurable(), variant },
            global: { stubs: realPriceStubs },
          });
          expect(wrapper.find('[data-testid="card-price"]').text()).toBe(
            '199,00 kr',
          );
        },
      );

      it.each(['grid', 'list'] as const)(
        'shows a price of 0 in the %s variant',
        (variant) => {
          const wrapper = mountComponent(ProductCard, {
            props: {
              product: makeProduct({
                configurable: true,
                unitPrice: {
                  sellingPriceIncVat: 0,
                  sellingPriceIncVatFormatted: '0 kr',
                  isDiscounted: false,
                },
              }),
              variant,
            },
            global: { stubs: realPriceStubs },
          });
          expect(wrapper.find('[data-testid="card-price"]').text()).toBe(
            '0 kr',
          );
        },
      );

      it.each(['grid', 'list'] as const)(
        'shows no price when prices are hidden in the %s variant',
        (variant) => {
          hidePrices();
          const wrapper = mountComponent(ProductCard, {
            props: { product: configurable(), variant },
            global: { stubs: realPriceStubs },
          });
          expect(wrapper.find('[data-testid="card-price"]').exists()).toBe(
            false,
          );
        },
      );

      // Below md the row is `justify-between`: without a left child the
      // configure button would move to the left edge.
      it.each([false, true])(
        'keeps the price on the left of the list row, prices hidden: %s',
        (hidden) => {
          if (hidden) hidePrices();
          const wrapper = mountComponent(ProductCard, {
            props: { product: configurable(), variant: 'list' },
            global: { stubs },
          });
          const row = wrapper.find('.justify-between');
          const buttons = wrapper
            .find('[data-testid="configure-product-link"]')
            .element.closest('.shrink-0.items-center');
          expect(row.element.children).toHaveLength(2);
          expect(row.element.firstElementChild).toBe(
            wrapper.find('.price-display').element,
          );
          expect(row.element.lastElementChild).toBe(buttons);
        },
      );

      it('shows the price on the brief card shape', () => {
        const wrapper = mountComponent(ProductCard, {
          props: { product: brief(true) },
          global: { stubs },
        });
        expect(wrapper.find('[data-testid="price"]').text()).toBe('3 200 kr');
      });

      // Portal favourites passes the brief shape in both views.
      describe('on the brief card shape in the list variant', () => {
        it.each([true, false])(
          'shows the price, configurable: %s',
          (isConfigurable) => {
            const wrapper = mountComponent(ProductCard, {
              props: { product: brief(isConfigurable), variant: 'list' },
              global: { stubs },
            });
            expect(wrapper.find('[data-testid="price"]').text()).toBe(
              '3 200 kr',
            );
          },
        );

        it('shows a sale price beside the struck-through price', () => {
          const wrapper = mountComponent(ProductCard, {
            props: {
              product: { ...brief(false), salePrice: '2 400 kr' },
              variant: 'list',
            },
            global: { stubs },
          });
          expect(wrapper.find('[data-testid="sale-price"]').text()).toBe(
            '2 400 kr',
          );
          expect(wrapper.find('[data-testid="original-price"]').text()).toBe(
            '3 200 kr',
          );
        });

        // Below md the row is `justify-between`: without a left child the
        // configure button would move to the left edge.
        it.each([false, true])(
          'keeps the left slot of the row, prices hidden: %s',
          (hidden) => {
            if (hidden) hidePrices();
            const wrapper = mountComponent(ProductCard, {
              props: { product: brief(true), variant: 'list' },
              global: { stubs },
            });
            const row = wrapper.find('.justify-between');
            const buttons = wrapper
              .find('[data-testid="configure-product-link"]')
              .element.closest('.shrink-0.items-center');
            expect(row.element.children).toHaveLength(2);
            expect(row.element.lastElementChild).toBe(buttons);
            expect(wrapper.text().includes('3 200 kr')).toBe(!hidden);
          },
        );
      });

      it('shows no price on the brief card shape when prices are hidden', () => {
        hidePrices();
        const wrapper = mountComponent(ProductCard, {
          props: { product: brief(true) },
          global: { stubs },
        });
        expect(wrapper.text()).not.toContain('3 200 kr');
      });
    });
  });

  // A card cannot pick between SKUs, so it sends the buyer to the product page.
  describe('product with several SKUs', () => {
    afterEach(() => {
      mockCanAccess.mockReset().mockReturnValue(true);
      mockIsCatalogMode.value = false;
    });

    const twoSkus = [
      { skuId: 101, name: 'S', stock: { totalStock: 5 } },
      { skuId: 102, name: 'M', stock: { totalStock: 5 } },
    ];
    const severalSkus = (overrides: Record<string, unknown> = {}) =>
      makeProduct({ skus: twoSkus, ...overrides });
    const goToProduct = '[data-testid="go-to-product-link"]';

    it.each(['grid', 'list'] as const)(
      'offers "Gå till produkt" linking to the product page in the %s variant',
      (variant) => {
        const wrapper = mountComponent(ProductCard, {
          props: { product: severalSkus(), variant },
          global: { stubs },
        });
        const link = wrapper.find(goToProduct);
        expect(link.exists()).toBe(true);
        expect(link.element.tagName).toBe('A');
        expect(link.attributes('href')).toBe('/se/en/p/products/test-product');
        expect(link.text()).toContain('product.go_to_product');
      },
    );

    it.each(['grid', 'list'] as const)(
      'renders no quantity input and no add-to-cart in the %s variant',
      (variant) => {
        const wrapper = mountComponent(ProductCard, {
          props: { product: severalSkus(), variant },
          global: { stubs },
        });
        expect(wrapper.find('.quantity-input').exists()).toBe(false);
        expect(
          wrapper.find('[data-testid="add-to-cart-button"]').exists(),
        ).toBe(false);
      },
    );

    it.each(['grid', 'list'] as const)(
      'keeps quantity and add-to-cart for a product with one SKU in the %s variant',
      (variant) => {
        const wrapper = mountComponent(ProductCard, {
          props: { product: makeProduct(), variant },
          global: { stubs },
        });
        expect(wrapper.find(goToProduct).exists()).toBe(false);
        expect(wrapper.find('.quantity-input').exists()).toBe(true);
        expect(
          wrapper.find('[data-testid="add-to-cart-button"]').exists(),
        ).toBe(true);
      },
    );

    it.each(['grid', 'list'] as const)(
      'lets a configurable product keep its configure link in the %s variant',
      (variant) => {
        const wrapper = mountComponent(ProductCard, {
          props: { product: severalSkus({ configurable: true }), variant },
          global: { stubs },
        });
        expect(
          wrapper.find('[data-testid="configure-product-link"]').exists(),
        ).toBe(true);
        expect(wrapper.find(goToProduct).exists()).toBe(false);
      },
    );

    it.each(['grid', 'list'] as const)(
      'shows the out-of-stock block when no SKU has stock in the %s variant',
      (variant) => {
        const wrapper = mountComponent(ProductCard, {
          props: {
            product: severalSkus({
              totalStock: {
                inStock: 0,
                oversellable: 0,
                totalStock: 0,
                static: 0,
              },
            }),
            variant,
          },
          global: { stubs },
        });
        expect(wrapper.find('[data-testid="oos-block"]').exists()).toBe(true);
        expect(wrapper.find(goToProduct).exists()).toBe(false);
      },
    );

    it.each(['grid', 'list'] as const)(
      'offers no button without order access in the %s variant',
      (variant) => {
        mockCanAccess.mockReturnValue(false);
        const wrapper = mountComponent(ProductCard, {
          props: { product: severalSkus(), variant },
          global: { stubs },
        });
        expect(wrapper.find(goToProduct).exists()).toBe(false);
      },
    );

    it('offers no button in catalog mode', () => {
      mockIsCatalogMode.value = true;
      const wrapper = mountComponent(ProductCard, {
        props: { product: severalSkus() },
        global: { stubs },
      });
      expect(wrapper.find(goToProduct).exists()).toBe(false);
    });

    it.each(['grid', 'list'] as const)(
      'reads the SKU count of a brief card in the %s variant',
      (variant) => {
        const brief = {
          name: 'Favourite',
          alias: 'favourite',
          price: '100 kr',
          skuId: 7,
        };
        const several = mountComponent(ProductCard, {
          props: { product: { ...brief, skuCount: 2 }, variant },
          global: { stubs },
        });
        expect(several.find(goToProduct).attributes('href')).toBe(
          '/se/en/p/favourite',
        );
        expect(
          several.find('[data-testid="add-to-cart-button"]').exists(),
        ).toBe(false);

        for (const product of [brief, { ...brief, skuCount: 1 }]) {
          const one = mountComponent(ProductCard, {
            props: { product, variant },
            global: { stubs },
          });
          expect(one.find(goToProduct).exists()).toBe(false);
          expect(one.find('[data-testid="add-to-cart-button"]').exists()).toBe(
            true,
          );
        }
      },
    );
  });

  describe('catalog mode', () => {
    afterEach(() => {
      mockIsCatalogMode.value = false;
    });

    it('hides add-to-cart button in grid variant when catalog mode is active', () => {
      mockIsCatalogMode.value = true;
      const wrapper = mountComponent(ProductCard, {
        props: { product: makeProduct() },
        global: { stubs },
      });
      expect(wrapper.find('[data-testid="add-to-cart-button"]').exists()).toBe(
        false,
      );
    });

    it('hides add-to-cart button in list variant when catalog mode is active', () => {
      mockIsCatalogMode.value = true;
      const wrapper = mountComponent(ProductCard, {
        props: { product: makeProduct(), variant: 'list' },
        global: { stubs },
      });
      expect(wrapper.find('[data-testid="add-to-cart-button"]').exists()).toBe(
        false,
      );
    });
  });
});
