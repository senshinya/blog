import type { Collections, ContentCollectionItem } from '@nuxt/content'
import type { H3Event } from 'h3'
import { pascalCase } from 'es-toolkit/string'
import XmlBuilder from 'fast-xml-builder'
import { Temporal } from 'temporal-polyfill'
import blogConfig from '~~/blog.config'
import en from '~~/i18n/locales/en'
import ja from '~~/i18n/locales/ja'
import zh from '~~/i18n/locales/zh'
import packageJson from '~~/package.json'
import { toZonedTemporal } from '~~/shared/utils/time'

const MESSAGES = { zh, en, ja } as const

const builder = new XmlBuilder({
	attributeNamePrefix: '$',
	cdataPropName: '$',
	format: true,
	ignoreAttributes: false,
	textNodeName: '_',
})

function formatIsoDate(date?: string) {
	if (!date)
		return
	try {
		return toZonedTemporal(date).toInstant().toString()
	}
	catch {
		console.error('Invalid date format', date)
		return date
	}
}

// term 留分类 id（机器可读），label 补上展示名给订阅器直接显示 ——
// 三语 feed 各自按其 locale 从对应词条表（MESSAGES[locale].category）取展示名
function getCategoryLabel(category: string | undefined, locale: keyof typeof MESSAGES) {
	if (!category)
		return undefined
	const categories = MESSAGES[locale].category
	return categories[category as keyof typeof categories] ?? category
}

export async function buildAtomFeed(event: H3Event, locale: keyof typeof MESSAGES) {
	const collection = `content_${locale}` as keyof Collections
	const site = MESSAGES[locale].site
	const language = blogConfig.locales.find(l => l.code === locale)!.language
	// 默认语言不带前缀，其余语言的页面与 feed 自身都在 /<locale> 下
	const prefix = locale === 'zh' ? '' : `/${locale}`

	const getUrl = (path: string | undefined) =>
		new URL(`${prefix}${path ?? ''}`, blogConfig.url).toString()

	const renderContent = (post: ContentCollectionItem) => [
		post.image && `<img src="${post.image}" alt="${post.title}" />`,
		post.description && `<p>${post.description}</p>`,
		`<a class="view-full" href="${getUrl(post.path)}" target="_blank">${site.readFull}</a>`,
	].join(' ')

	const posts = await queryCollection(event, collection)
		.where('stem', 'LIKE', 'posts/%')
		.where('draft', '=', false)
		.order('date', 'DESC')
		.limit(blogConfig.feed.limit)
		.all()

	const entries = posts.map(post => ({
		id: getUrl(post.path),
		title: post.title ?? '',
		// Atom 的 <updated> 是必填元素（RFC 4287 §4.2.15），不能因为字段删了就不发。
		// 改用创建日期 —— 原先这里取的 post.updated 其实一篇文章都没写过，
		// 等于一直在给 formatIsoDate 喂 undefined，顺带上面那句 order('updated') 也是在按空列排
		updated: formatIsoDate(post.date),
		author: { name: post.author || blogConfig.author.name, uri: post.authorUrl },
		content: {
			$type: 'html',
			$: renderContent(post),
		},
		link: { $href: getUrl(post.path) },
		summary: post.description,
		category: { $term: post.categories?.[0], $label: getCategoryLabel(post.categories?.[0], locale) },
		published: formatIsoDate(post.published ?? post.date),
	}))

	const runtimeConfig = useRuntimeConfig()

	const feed = {
		$xmlns: 'http://www.w3.org/2005/Atom',
		id: new URL(`${prefix}/`, blogConfig.url).toString(),
		title: site.title,
		updated: runtimeConfig.public.buildTime,
		description: site.description, // RSS 2.0
		author: {
			name: blogConfig.author.name,
			email: blogConfig.author.email,
			uri: blogConfig.author.homepage,
		},
		link: [
			{ $href: new URL(`${prefix}/atom.xml`, blogConfig.url).toString(), $rel: 'self' },
			{ $href: new URL(`${prefix}/`, blogConfig.url).toString(), $rel: 'alternate' },
		],
		language, // RSS 2.0
		generator: {
			$uri: 'https://github.com/L33Z22L11/blog-v3',
			$version: packageJson.version,
			_: pascalCase(packageJson.name),
		},
		icon: blogConfig.favicon,
		logo: blogConfig.author.avatar, // Ratio should be 2:1
		rights: `© ${Temporal.Now.plainDateISO().year.toString()} ${blogConfig.author.name}`,
		subtitle: site.subtitle,
		entry: entries,
	}

	return builder.build({
		'?xml': { $version: '1.0', $encoding: 'UTF-8' },
		'?xml-stylesheet': blogConfig.feed.enableStyle ? { $type: 'text/xsl', $href: '/assets/atom.xsl' } : undefined,
		feed,
	})
}
