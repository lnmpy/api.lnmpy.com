import { Hono } from "hono";
import yaml from "js-yaml";
import { ClashConfig } from "./types";
import { buildProxyGroup } from "./buildProxyGroup";
import { buildRule } from "./buildRules";
import { buildProxy, mergeUserinfo } from "./buildProxy";
import { loadExtConfig as buildWithExtConfig } from "./loadExtConfig";
import { handleGetRuleset } from "./getRuleset";


async function loadR2Profile(
	requestParams: Record<string, string>,
	r2_storgae: R2Bucket,
): Promise<string> {
	const profile = requestParams["profile"];
	delete requestParams["profile"];
	if (!profile) {
		return "";
	}
	const profileObject = await r2_storgae.get(
		`clash_converter_profile/${profile}`,
	);
	if (!profileObject) {
		return "";
	}
	return profileObject.text();
}

async function loadR2Template(
	requestParams: Record<string, string>,
	r2_storgae: R2Bucket,
): Promise<string> {
	const template = requestParams["template"] || "base";
	delete requestParams["template"];
	const templateObject = await r2_storgae.get(
		`clash_converter_template/${template}.yaml`,
	);
	if (!templateObject) {
		throw new Error(`Template '${template}' not found`);
	}
	return templateObject.text();
}

function parseProfileParams(profileParams: string): Record<string, string> {
	const result: Record<string, string> = {};
	for (const line of profileParams.split(/\r?\n/)) {
		const idx = line.indexOf("=");
		if (idx > 0) {
			result[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
		}
	}
	return result;
}

const app = new Hono<{
	Bindings: {
		r2_storgae: R2Bucket;
	}
}>();
app.get("/", async (c) => {
	try {
		let requestParams: Record<string, any> = { ...c.req.query() };
		const profileParams = await loadR2Profile(requestParams, c.env.r2_storgae);
		if (profileParams) {
			requestParams = {
				...parseProfileParams(profileParams),
				...requestParams,
			};
		}

		if (!requestParams["url"]) {
			return c.text("url parameter missing", 404, {
				"Content-Type": "text/plain;charset=utf-8",
			});
		}

		let clashConfig = yaml.load(await loadR2Template(requestParams, c.env.r2_storgae)) as ClashConfig;
		clashConfig = await buildProxy(clashConfig, requestParams, c.env.r2_storgae);

		if (clashConfig.proxies.length === 0) {
			return c.text("url no proxies", 400, {
				"Content-Type": "text/plain;charset=utf-8",
			});
		}

		clashConfig = await buildRule(clashConfig, requestParams, c.env.r2_storgae);
		clashConfig = await buildProxyGroup(clashConfig, requestParams);
		clashConfig = await buildWithExtConfig(clashConfig, requestParams);

		const userinfo = mergeUserinfo([clashConfig["subscription-userinfo"] || ""]);
		if (userinfo) {
			c.header("subscription-userinfo", userinfo);
		}

		const dumpString = yaml.dump(JSON.parse(JSON.stringify(clashConfig)), {
			indent: 2,
		});

		return c.text(dumpString, 200, {
			"Content-Type": "text/plain;charset=utf-8",
		});
	} catch (error: any) {
		return c.text(`Internal Server Error: ${error.message}`, 500, {
			"Content-Type": "text/plain;charset=utf-8",
		});
	}
});

app.get("/getruleset", async (c) => {
	try {
		const url = c.req.query("url");
		const type = c.req.query("type");

		if (!url) {
			return c.text("url parameter missing", 400, {
				"Content-Type": "text/plain;charset=utf-8",
			});
		}

		const yamlResult = await handleGetRuleset(url, type);

		return c.text(yamlResult, 200, {
			"Content-Type": "text/plain;charset=utf-8",
			"Cache-Control": "public, max-age=86400",
		});
	} catch (error: any) {
		return c.text(`GetRuleset Error: ${error.message}`, 500, {
			"Content-Type": "text/plain;charset=utf-8",
		});
	}
});

export default app;
