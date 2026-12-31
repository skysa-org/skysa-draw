import {
	BROWSER_ONLY_GLOBALS,
	CELL_SYNTAX,
	NODE_BUILTINS,
	NOT_ABOVE,
	RESTRICTED_SYNTAX,
	skysa,
} from '@skysa/eslint-config';
import globals from 'globals';

const CLIENT_BELOW_SYNC = (also = []) => {
	const names = [
		'createEmitter',
		'createStore',
		'setTimer',
		'sleep',
		'afterThis',
		'useLatest',
		...also,
	];
	return {
		name: '@skysa/client',
		allowImportNames: names,
		message: `the kit’s client holds the sync layer: below it, take only ${names.join(', ')}.`,
	};
};

const CORE_IMPORTS = [
	{
		group: NODE_BUILTINS,
		message: 'packages/core must not depend on Node built-ins.',
	},
	{
		group: ['@skysa/draw-web', '@skysa/draw-api', '**/apps/**'],
		message: 'packages/core must not import from apps/*.',
	},
	{
		group: ['sync', 'client', 'server', 'pwa'].flatMap((kit) => [
			`@skysa/${kit}`,
			`@skysa/${kit}/*`,
		]),
		message: 'packages/core uses of the kit only @skysa/protocol and @skysa/storage.',
	},
];

const LETTERS = '/[A-Za-z]/';
const SHOWN_PROP =
	'JSXAttribute[name.name=/^(aria-(label|description|roledescription|valuetext|placeholder)|title|placeholder|alt|label|text|message|description|[a-z]+(Label|Text|Title|Message))$/]';
const INLINE_WORDS = [
	`JSXText[value=${LETTERS}]`,
	`${SHOWN_PROP} > Literal[value=${LETTERS}]`,
	...[':matches(JSXElement, JSXFragment)', SHOWN_PROP].flatMap((parent) => {
		const said = `${parent} > JSXExpressionContainer`;
		return [
			`${said} > Literal[value=${LETTERS}]`,
			`${said} > :matches(ConditionalExpression, LogicalExpression) > Literal[value=${LETTERS}]`,
			`${said} > ConditionalExpression > ConditionalExpression > Literal[value=${LETTERS}]`,
			`${said} > TemplateLiteral > TemplateElement[value.raw=${LETTERS}]`,
		];
	}),
].map((selector) => ({
	selector,
	message: "Words the user reads come from the catalog: t('…') from src/i18n/t.js.",
}));

const GENERATED_FILES = ['**/dev-dist/**', '**/routeTree.gen.ts', '**/worker-configuration.d.ts'];

const APPS_WEB_REACT_VERSION = '19.3.0';

export default skysa({
	root: import.meta.dirname,
	ignores: GENERATED_FILES,
	react: { files: ['apps/web/**/*.{ts,tsx}'], version: APPS_WEB_REACT_VERSION },
	hardening: {
		effects: {
			allow: [
				'apps/web/src/hooks/useDocumentTitle.ts',
				'apps/web/src/hooks/useListener.ts',
				'apps/web/src/hooks/useFocusOnMount.ts',
				'apps/web/src/components/ui/useFocusReturn.ts',
			],
			hint: 'Do the work in the handler that caused it, a ref callback that returns its cleanup, or useListener, useFocusOnMount and useDocumentTitle from src/hooks/, and read a value that must stay fresh with useLatest from @skysa/client.',
		},
		comments: {
			hint: 'Say it in a name, a type or a test; a decision goes in docs/ARCHITECTURE.md or docs/decisions/, a vendor behaviour is a comment that is only its URL, and an exported API takes JSDoc.',
		},
		timers: {
			allow: ['apps/web/src/lib/timers.ts'],
			hint: 'Import setTimer, sleep or afterThis from @skysa/client, or nextFrame, handBack or framesDrawn from src/lib/timers.ts.',
		},
	},
	blocks: [
		{
			files: ['apps/web/src/**/*.tsx'],
			rules: {
				'no-restricted-syntax': [
					'error',
					...RESTRICTED_SYNTAX,
					...INLINE_WORDS,
					...CELL_SYNTAX,
				],
			},
		},

		{
			files: ['packages/core/src/**/*.ts'],
			languageOptions: { globals: globals.browser },
			rules: {
				'no-restricted-globals': [
					'error',
					...BROWSER_ONLY_GLOBALS.map((name) => ({
						name,
						message: 'packages/core must run in the browser, Node and Workers alike.',
					})),
				],
				'no-restricted-imports': ['error', { patterns: CORE_IMPORTS }],
			},
		},
		{
			files: ['packages/core/src/names/**/*.ts'],
			rules: {
				'no-restricted-imports': [
					'error',
					{
						patterns: [
							...CORE_IMPORTS,
							NOT_ABOVE(['drawing'], 'names/ sits below drawing.'),
						],
					},
				],
			},
		},
		{
			files: ['apps/api/src/**/*.ts'],
			languageOptions: { globals: globals.node },
			rules: {
				'no-restricted-imports': [
					'error',
					{
						patterns: [
							{
								group: NODE_BUILTINS,
								message:
									'the Worker runs without nodejs_compat — Web Crypto and fetch only.',
							},
							{
								group: ['cloudflare:*'],
								message:
									'the Workers runtime is named in the kit’s @skysa/server, which this package re-exports.',
							},
						],
					},
				],
			},
		},
		{
			files: ['apps/api/src/**/*.ts'],
			ignores: ['apps/api/src/worker.ts'],
			rules: {
				'no-restricted-globals': [
					'error',
					{
						name: 'process',
						message:
							'apps/api reads env only in src/worker.ts; take config via createApp(options).',
					},
				],
				'no-restricted-syntax': [
					'error',
					...RESTRICTED_SYNTAX,
					...CELL_SYNTAX,
					{
						selector:
							"MemberExpression[object.name='globalThis'][property.name='process']",
						message:
							'apps/api reads env only in src/worker.ts; take config via createApp(options).',
					},
				],
			},
		},
		{
			files: ['apps/api/src/worker.ts'],
			rules: { 'no-console': 'off' },
		},

		{
			files: ['apps/web/src/store/**/*.{ts,tsx}'],
			rules: {
				'no-restricted-imports': [
					'error',
					{
						paths: [CLIENT_BELOW_SYNC(['CredentialRecord', 'PENDING_CREDENTIAL_ID'])],
						patterns: [
							NOT_ABOVE(
								['components', 'drawing', 'routes', 'sync'],
								'the store is the data layer: it does not import the sync layer, the UI or the editor.'
							),
						],
					},
				],
			},
		},
		{
			files: ['apps/web/src/sync/**/*.{ts,tsx}'],
			rules: {
				'no-restricted-imports': [
					'error',
					{
						patterns: [
							NOT_ABOVE(
								['components', 'drawing', 'routes'],
								'the sync layer drives the store; it does not import the UI.'
							),
						],
					},
				],
			},
		},
		{
			files: ['apps/web/src/lib/**/*.{ts,tsx}'],
			rules: {
				'no-restricted-imports': [
					'error',
					{
						paths: [CLIENT_BELOW_SYNC()],
						patterns: [
							NOT_ABOVE(
								['components', 'drawing', 'store', 'routes', 'sync'],
								'lib/ is the bottom layer: it imports nothing of the app.'
							),
						],
					},
				],
			},
		},
		{
			files: ['apps/web/src/errors/**/*.{ts,tsx}', 'apps/web/src/hooks/**/*.{ts,tsx}'],
			rules: {
				'no-restricted-imports': [
					'error',
					{
						paths: [CLIENT_BELOW_SYNC(['ApiError'])],
						patterns: [
							NOT_ABOVE(
								['components', 'drawing', 'routes', 'store', 'sync'],
								'errors/ and hooks/ sit below the store and the sync layer: they do not import them or the UI.'
							),
						],
					},
				],
			},
		},

		{
			files: ['apps/web/src/drawing/**/*.{ts,tsx}'],
			rules: {
				'no-restricted-imports': [
					'error',
					{
						paths: [CLIENT_BELOW_SYNC()],
						patterns: [
							NOT_ABOVE(
								['routes', 'sync'],
								'the editor is a view: it does not import routes or the sync layer.'
							),
						],
					},
				],
			},
		},

		{
			files: ['apps/web/src/drawing/**/*.ts'],
			ignores: ['**/*.test.ts', '**/tests/**', '**/*.config.ts'],
			rules: {
				'functional/immutable-data': [
					'error',
					{
						ignoreMapsAndSets: true,
						ignoreAccessorPattern: [
							'**.current',
							'window.**',
							'ctx.**',
							'**.ctx.**',
							'canvas.**',
							'**.canvas.**',
						],
					},
				],
			},
		},
	],
});
