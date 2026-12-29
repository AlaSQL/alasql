/*! Based on FileSaver.js 1.3.2
 * By Eli Grey, http://eligrey.com
 * License: MIT
 *   See https://github.com/eligrey/FileSaver.js/blob/master/LICENSE.md
 */

export default function install(alasql, internal) {
	const utils = alasql.utils;

	// Some programs, such as Excel, only read a text file as UTF-8 when it starts with a BOM
	function addBom(blob) {
		if (
			/^\s*(?:text\/\S*|application\/xml|\S*\/\S*\+xml)\s*;.*charset\s*=\s*utf-8/i.test(blob.type)
		) {
			return new Blob(['\ufeff', blob], {type: blob.type});
		}
		return blob;
	}

	function saveAs(blob, name, noAutoBom) {
		// A page can have its own variable named URL
		const URL = utils.global.URL;
		const url = URL.createObjectURL(noAutoBom ? blob : addBom(blob));
		const link = document.createElement('a');
		link.href = url;
		link.download = name || blob.name || 'download';
		setTimeout(() => {
			link.dispatchEvent(new MouseEvent('click'));
			// There is no event for a finished download, so keep the file available for a while
			setTimeout(() => URL.revokeObjectURL(url), 40 * 1000);
		});
	}

	if (utils.isBrowser && !utils.isWebWorker) {
		utils.saveAs = saveAs;
	}
	internal.saveAs = utils.saveAs;
}
