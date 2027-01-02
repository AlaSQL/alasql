if (typeof exports === 'object') {
	var assert = require('assert');
	var alasql = require('..');
} else {
	__dirname = '.';
}

//if(typeof exports != 'object') {

describe('Test 184 - SELECT INDEX', function () {
	it('0.test _', function (done) {
		var data = [1, 2, 3, 4, 1, 2, 2, 3];
		var res = alasql('SELECT _, ARRAY(_) FROM ? GROUP BY _', [data]);
		// console.log(res);
		assert.deepStrictEqual(res, [
			{_: 1, 'ARRAY(_)': [1, 1]},
			{_: 2, 'ARRAY(_)': [2, 2, 2]},
			{_: 3, 'ARRAY(_)': [3, 3]},
			{_: 4, 'ARRAY(_)': [4]},
		]);
		done();
	});

	// it('0.test _',function(done){
	//   var data = [1,2,3,4,1,2,2,3];
	//   var res = alasql('SELECT one._, ARRAY(_) FROM ? one GROUP BY one._',[data]);
	//   console.log(res);
	//   assert(false);
	//   done();
	// });

	it('1. SELECT INDEX', function (done) {
		var data = [1, 2, 3, 4, 1, 2, 2, 3];
		var res = alasql('SELECT INDEX _,ARRAY(_) FROM ? GROUP BY _', [data]);
		//      console.log(res);
		assert.deepStrictEqual(res, {1: [1, 1], 2: [2, 2, 2], 3: [3, 3], 4: [4]});
		//      console.log(res);

		var res = alasql('SELECT INDEX _,COUNT(*) FROM ? GROUP BY _', [data]);
		//      console.log(res);
		assert.deepStrictEqual(res, {1: 2, 2: 3, 3: 2, 4: 1});
		//      console.log(res);
		//      var res = alasql('SELECT TEXT COUNT(*),ARRAY(_) FROM ? GROUP BY _',[data]);
		//      assert(res = '')
		//      console.log(res);
		done();
	});

	it('2. SELECT INDEX keeps the last value of a repeated key', function () {
		var data = [
			{k: 'b', v: 1},
			{k: 'a', v: 2},
			{k: 'b', v: 3},
			{k: '__proto__', v: 4},
		];
		var res = alasql('SELECT INDEX k, v FROM ?', [data]);
		assert.deepStrictEqual(Object.entries(res), [
			['b', 3],
			['a', 2],
			['__proto__', 4],
		]);
	});

	it('3. SELECT INDEX over many rows', function () {
		// Copying the result for each row took far longer than the test timeout here
		var data = Array.from({length: 10000}, (_, i) => ({k: 'k' + i, v: i}));
		var res = alasql('SELECT INDEX k, v FROM ?', [data]);
		assert.strictEqual(Object.keys(res).length, 10000);
		assert.strictEqual(res.k9999, 9999);
	});
});
