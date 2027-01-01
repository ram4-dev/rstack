#!/usr/bin/env node
import {readFileSync} from 'node:fs';
import {parseArgs} from 'node:util';
import {checkPortableCatalog, resolveModel} from './model-config.mjs';
import {resolveT3Model} from './t3-model.mjs';

try {
  const {values} = parseArgs({options: {
    role: {type: 'string'}, harness: {type: 'string'}, profile: {type: 'string'},
    model: {type: 'string'}, reasoning: {type: 'string'}, config: {type: 'string'},
    catalog: {type: 'string'}, instance: {type: 'string'}, help: {type: 'boolean'},
  }});
  if (values.help) {
    console.log('node scripts/model.mjs --role <implementation|verifier|ui-auditor|architect|captain> --harness <capy|pi-roam|t3-code> [--profile <perfil>] [--model <id>] [--reasoning <nivel|none>] [--config <ruta>] [--catalog <ruta|->] [--instance <id de T3 Code>]');
  } else {
    const isT3 = values.harness === 't3-code';
    if (isT3 && !values.catalog) throw new Error('T3 Code requiere --catalog con la salida de orchestrator_capabilities.');
    if (!isT3 && values.instance !== undefined) throw new Error('--instance es para T3 Code.');
    const options = {...values, configPath: values.config};
    const catalog = values.catalog === undefined ? undefined
      : JSON.parse(readFileSync(values.catalog === '-' ? 0 : values.catalog, 'utf8'));
    if (isT3) {
      console.log(JSON.stringify(resolveT3Model(options, catalog, values.instance)));
    } else {
      const selection = resolveModel(options);
      if (catalog !== undefined) checkPortableCatalog(selection, catalog, values.harness);
      console.log(JSON.stringify(selection));
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
