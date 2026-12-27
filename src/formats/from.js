import {asError, fromSource, withSource} from '../engine/source.js';

export default function install(alasql, internal) {
	var getXLSX = internal.getXLSX;
	/*
//
// FROM functions Alasql.js
// Date: 11.12.2014
// (c) 2014, Andrey Gershun
//
*/

	/**
 Meteor
 */

	/* global alasql Tabletop document Event */

	alasql.from.METEOR = function (filename, opts, cb, idx, query) {
		var res = filename.find(opts).fetch();
		if (cb) res = cb(res, idx, query);

		return res;
	};

	/**
 Google Spreadsheet reader
 */
	alasql.from.TABLETOP = function (key, opts, cb, idx, query) {
		var res = [];

		var opt = {headers: true, simpleSheet: true, key: key};
		alasql.utils.extend(opt, opts);
		opt.callback = function (data) {
			res = data;
			if (cb) res = cb(res, idx, query);
		};

		Tabletop.init(opt);
		return null;
	};

	alasql.from.HTML = function (selector, opts, cb, idx, query) {
		var opt = {};
		alasql.utils.extend(opt, opts);

		var sel = document.querySelector(selector);
		if (!sel || sel.tagName !== 'TABLE') {
			throw new Error('Selected HTML element is not a TABLE');
		}

		var res = [];
		var headers = opt.headers;

		if (headers && !Array.isArray(headers)) {
			headers = [];
			var ths = sel.querySelector('thead tr').children;
			for (var i = 0; i < ths.length; i++) {
				if (!(ths.item(i).style && ths.item(i).style.display === 'none' && opt.skipdisplaynone)) {
					headers.push(ths.item(i).textContent);
				} else {
					headers.push(undefined);
				}
			}
		}
		//	console.log(headers);

		var trs = sel.querySelectorAll('tbody tr');

		for (var j = 0; j < trs.length; j++) {
			var tds = trs.item(j).children;
			var r = {};
			for (i = 0; i < tds.length; i++) {
				if (!(tds.item(i).style && tds.item(i).style.display === 'none' && opt.skipdisplaynone)) {
					if (headers) {
						r[headers[i]] = tds.item(i).textContent;
					} else {
						r[i] = tds.item(i).textContent;
						//				console.log(r);
					}
				}
			}
			res.push(r);
		}
		//console.log(res);
		if (cb) {
			res = cb(res, idx, query);
		}
		return res;
	};

	alasql.from.RANGE = function (start, finish, cb, idx, query) {
		var res = [];
		for (var i = start; i <= finish; i++) {
			res.push(i);
		}
		//	res = new alasql.Recordset({data:res,columns:{columnid:'_'}});
		if (cb) {
			res = cb(res, idx, query);
		}
		return res;
	};

	/**
	 * UNNEST function - converts an array into a table for use in FROM clauses
	 *
	 * This function enables flattening of nested arrays when used with CROSS APPLY or OUTER APPLY.
	 *
	 * @param {Array} arr - The array to unnest
	 * @param {Object} opts - Options (reserved for future use)
	 * @param {Function} cb - Callback function
	 * @param {number} idx - Index
	 * @param {Object} query - Query object
	 * @returns {Array} The input array, or empty array if input is not an array
	 *
	 * @example
	 * // Flatten nested arrays
	 * SELECT b.name, e.id, e.value
	 * FROM data AS b
	 * CROSS APPLY (SELECT * FROM UNNEST(b.entries)) AS e
	 */
	alasql.from.UNNEST = function (arr, opts, cb, idx, query) {
		var res = arr;
		if (!Array.isArray(res)) {
			res = [];
		}
		if (cb) {
			res = cb(res, idx, query);
		}
		return res;
	};

	// Read data from any file
	alasql.from.FILE = function (filename, opts, cb, idx, query) {
		var fname;
		if (typeof filename === 'string') {
			fname = filename;
		} else if (filename instanceof Event) {
			fname = filename.target.files[0].name;
		} else {
			throw new Error('Wrong usage of FILE() function');
		}

		var parts = fname.split('.');
		var ext = parts[parts.length - 1].toUpperCase();
		if (alasql.from[ext]) {
			return alasql.from[ext](filename, opts, cb, idx, query);
		} else {
			throw new Error('Cannot recognize file type for loading');
		}
	};

	// File sources

	alasql.from.JSON = fromSource(fileSource({ext: 'json', parse: parseJSON}));
	alasql.from.JSONL = orEmptyArray(fileSource({ext: 'jsonl', parse: parseJSONL}));
	alasql.from.NDJSON = orEmptyArray(fileSource({ext: 'ndjson', parse: parseJSONL}));
	alasql.from.TXT = fromSource(fileSource({ext: 'txt', parse: parseTXT}));
	alasql.from.CSV = fromSource(csvSource({ext: 'csv'}));
	alasql.from.TAB = alasql.from.TSV = fromSource(csvSource({ext: 'tab', separator: '\t'}));
	alasql.from.XLS = fromSource(fileSource({ext: 'xls', binary: true, parse: parseSheet}));
	alasql.from.XLSX = fromSource(fileSource({ext: 'xlsx', binary: true, parse: parseSheet}));
	alasql.from.ODS = fromSource(fileSource({ext: 'ods', binary: true, parse: parseSheet}));

	function fileSource({ext, binary, parse}) {
		return {
			open([filename, opts], async, query, idx) {
				const path = alasql.utils.autoExtFilename(filename, ext, opts);
				const data = readFile(path, binary, async);
				if (data instanceof Promise) return data.then(d => parse(d, opts, query, idx));
				return parse(data, opts, query, idx);
			},
		};
	}

	// CSV text with a line break is the content itself, not a file name
	function csvSource({ext, separator}) {
		const file = fileSource({ext, parse: parseCSV});
		return {
			open([contents, opts], async, query, idx) {
				contents = '' + contents;
				if (separator) opts = {...opts, separator};
				if (contents.includes('\n')) return parseCSV(contents, opts, query, idx);
				return file.open([contents, opts], async, query, idx);
			},
		};
	}

	// JSONL and NDJSON have always returned [] while the file is still being read
	function orEmptyArray(source) {
		const from = fromSource(source);
		source.whileReading = () => [];
		return withSource(source, function (arg, opts, cb, idx, query) {
			return from(arg, opts, cb, idx, query) ?? source.whileReading();
		});
	}

	// The data of a file, or a promise of it when the file answers later
	function readFile(path, binary, async) {
		const load = binary ? alasql.utils.loadBinaryFile : alasql.utils.loadFile;
		let now = true;
		let answer, resolve, reject;
		const later = new Promise((res, rej) => ((resolve = res), (reject = rej)));
		load(
			path,
			async,
			data => (now ? (answer = {data}) : resolve(data)),
			error => (now ? (answer = {error: asError(error)}) : reject(asError(error)))
		);
		now = false;

		if (!answer) return later;
		if ('error' in answer) throw answer.error;
		return answer.data;
	}

	function parseJSON(data) {
		return JSON.parse(data);
	}

	function parseJSONL(data) {
		const rows = [];
		data.split(/\r?\n/).forEach((line, ix) => {
			const trimmed = line.trim();
			if (trimmed !== '') {
				// skip empty lines, we do not use filter on an input, as we want to preserve line numbers
				try {
					rows.push(JSON.parse(trimmed));
				} catch (e) {
					throw new Error(`Could not parse JSON at line ${ix}: ${e.toString()}`);
				}
			}
		});
		return rows;
	}

	function parseTXT(data) {
		const res = data.split(/\r?\n/);

		// Remove last line if empty
		if (res[res.length - 1] === '') {
			res.pop();
		}
		for (var i = 0, ilen = res.length; i < ilen; i++) {
			// Please avoid '===' here
			if (res[i] == +res[i]) {
				// eslint:ignore
				// jshint ignore:line
				res[i] = +res[i];
			}
			res[i] = [res[i]];
		}
		return res;
	}

	function parseCSV(text, opts, query, idx) {
		var opt = {
			separator: ',',
			quote: '"',
			headers: true,
			raw: false,
		};
		alasql.utils.extend(opt, opts);
		var hs = [];
		// Determine once whether to auto-convert: not raw mode, not SELECT INTO, and csvStringToNumber option is set
		const shouldAutoConvert = !opt.raw && !query?.intoKeepsText && alasql.options.csvStringToNumber;

		function potentialAutoConvert(val) {
			if (shouldAutoConvert && val !== undefined && val.length !== 0 && val == +val) {
				return +val;
			}
			return val;
		}

		var delimiterCode = opt.separator.charCodeAt(0);
		var quoteCode = opt.quote.charCodeAt(0);

		var EOL = {},
			EOF = {},
			rows = [],
			N = text.length,
			I = 0,
			n = 0,
			t,
			eol;
		function token() {
			if (I >= N) {
				return EOF;
			}
			if (eol) {
				return ((eol = false), EOL);
			}
			var j = I;
			if (text.charCodeAt(j) === quoteCode) {
				var i = j;
				while (i++ < N) {
					if (text.charCodeAt(i) === quoteCode) {
						if (text.charCodeAt(i + 1) !== quoteCode) {
							break;
						}
						++i;
					}
				}
				I = i + 2;
				var c = text.charCodeAt(i + 1);
				if (c === 13) {
					eol = true;
					if (text.charCodeAt(i + 2) === 10) {
						++I;
					}
				} else if (c === 10) {
					eol = true;
				}
				return text.substring(j + 1, i).replace(/""/g, '"');
			}
			while (I < N) {
				var c = text.charCodeAt(I++),
					k = 1;
				if (c === 10) {
					eol = true;
				} else if (c === 13) {
					eol = true;
					if (text.charCodeAt(I) === 10) {
						++I;
						++k;
					}
				} else if (c !== delimiterCode) {
					continue;
				}
				return text.substring(j, I - k);
			}
			return text.substring(j);
		}

		while ((t = token()) !== EOF) {
			var a = [];
			while (t !== EOL && t !== EOF) {
				a.push(t.trim());
				t = token();
			}

			if (opt.headers) {
				if (n === 0) {
					if (typeof opt.headers === 'boolean') {
						hs = a;
					} else if (Array.isArray(opt.headers)) {
						hs = opt.headers;
						var r = {};
						hs.forEach(function (h, idx) {
							r[h] = potentialAutoConvert(a[idx]);
						});
						rows.push(r);
					}
				} else {
					var r = {};
					hs.forEach(function (h, idx) {
						r[h] = potentialAutoConvert(a[idx]);
					});
					rows.push(r);
				}
				n++;
			} else {
				var r = {};
				a.forEach(function (v, idx) {
					r[idx] = potentialAutoConvert(a[idx]);
				});
				rows.push(r);
			}
		}

		if (opt.headers && query && query.sources && query.sources[idx]) {
			query.sources[idx].columns = hs.map(h => ({columnid: h}));
		}
		return rows;
	}

	function parseSheet(data, opts) {
		var X = getXLSX();
		var opt = {};
		alasql.utils.extend(opt, opts);
		if (typeof opt.headers === 'undefined') {
			opt.headers = true;
		}
		var res;

		if (data instanceof ArrayBuffer) {
			var arr = fixdata(data);
			var workbook = X.read(btoa(arr), {
				type: 'base64',
				...alasql.options.excel,
				...opts,
			});
		} else {
			var workbook = X.read(data, {
				type: 'binary',
				...alasql.options.excel,
				...opts,
			});
		}

		// Check if we should process multiple sheets
		var shouldProcessMultipleSheets =
			opt.sheetid === '*' || (Array.isArray(opt.sheetid) && opt.sheetid.length > 0);

		if (shouldProcessMultipleSheets) {
			// Process multiple sheets and combine into a single array
			res = [];
			var sheetsToProcess = opt.sheetid === '*' ? workbook.SheetNames : opt.sheetid;

			for (var s = 0; s < sheetsToProcess.length; s++) {
				var currentSheetId =
					opt.sheetid === '*'
						? sheetsToProcess[s]
						: typeof sheetsToProcess[s] === 'number'
							? workbook.SheetNames[sheetsToProcess[s]]
							: sheetsToProcess[s];

				if (workbook.Sheets[currentSheetId]) {
					var sheetData = processSheet(workbook, currentSheetId, opt);
					// Add sheet name to each row
					for (var r = 0; r < sheetData.length; r++) {
						sheetData[r]._sheet = currentSheetId;
					}
					res = res.concat(sheetData);
				}
			}
		} else {
			// Process single sheet (original behavior)
			var sheetid;
			if (typeof opt.sheetid === 'undefined') {
				sheetid = workbook.SheetNames[0];
			} else if (typeof opt.sheetid === 'number') {
				sheetid = workbook.SheetNames[opt.sheetid];
			} else {
				sheetid = opt.sheetid;
			}
			res = processSheet(workbook, sheetid, opt);
		}

		return res;
	}

	/**
	 * see https://github.com/SheetJS/js-xlsx/blob/5ae6b1965bfe3764656a96f536b356cd1586fec7/README.md
	 * for example of using readAsArrayBuffer under `Parsing Workbooks`
	 */
	function fixdata(data) {
		var o = '',
			l = 0,
			w = 10240;
		for (; l < data.byteLength / w; ++l)
			o += String.fromCharCode.apply(null, new Uint8Array(data.slice(l * w, l * w + w)));
		o += String.fromCharCode.apply(null, new Uint8Array(data.slice(l * w)));
		return o;
	}
	function getHeaderText(text) {
		// if casesensitive option is set to false and there is a text value return lowercase value of text
		if (text && alasql.options.casesensitive === false) {
			return text.toLowerCase();
		} else {
			return text;
		}
	}

	function processSheet(workbook, sheetid, sheetOpt) {
		var range;
		var sheetRes = [];
		if (typeof sheetOpt.range === 'undefined') {
			range = workbook.Sheets[sheetid]['!ref'];
		} else {
			range = sheetOpt.range;
			if (workbook.Sheets[sheetid][range]) {
				range = workbook.Sheets[sheetid][range];
			}
		}
		// if range has some value then data is present in the current sheet
		// else current sheet is empty
		if (range) {
			var rg = range.split(':');
			var col0 = rg[0].match(/[A-Z]+/)[0];
			var row0 = +rg[0].match(/[0-9]+/)[0];
			var col1 = rg[1].match(/[A-Z]+/)[0];
			var row1 = +rg[1].match(/[0-9]+/)[0];

			var hh = {};
			var xlscnCol0 = alasql.utils.xlscn(col0);
			var xlscnCol1 = alasql.utils.xlscn(col1);
			for (var j = xlscnCol0; j <= xlscnCol1; j++) {
				var col = alasql.utils.xlsnc(j);
				if (sheetOpt.headers) {
					if (workbook.Sheets[sheetid][col + '' + row0]) {
						hh[col] = getHeaderText(workbook.Sheets[sheetid][col + '' + row0].v);
					} else {
						hh[col] = getHeaderText(col);
					}
				} else {
					hh[col] = col;
				}
			}
			if (sheetOpt.headers) {
				row0++;
			}
			for (var i = row0; i <= row1; i++) {
				var row = {};
				for (var j = xlscnCol0; j <= xlscnCol1; j++) {
					var col = alasql.utils.xlsnc(j);
					if (workbook.Sheets[sheetid][col + '' + i]) {
						row[hh[col]] = workbook.Sheets[sheetid][col + '' + i].v;
					}
				}
				sheetRes.push(row);
			}
		} else {
			sheetRes.push([]);
		}

		// Remove last empty line (issue #548)
		if (
			sheetRes.length > 0 &&
			sheetRes[sheetRes.length - 1] &&
			Object.keys(sheetRes[sheetRes.length - 1]).length == 0
		) {
			sheetRes.pop();
		}

		return sheetRes;
	}
}
