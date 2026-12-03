var fs = require('fs'),
request = require('request'),
bodyParser = require('body-parser'),
crypto = require("crypto");
const execFile = require('child_process').execFile;
var path = require('path');
var async = require('async');
var debug = require('util').debuglog('rf');
const spawn = require('child_process').spawn;
var crypto = require("crypto");
var mysql = require('mysql');

var connection = mysql.createConnection({
  host     : 'localhost',
  user     : 'switch',
  password : 'newswitch',
  database : 'switches'
});

// Let each codesend process release the GPIO pin before starting the next one.
var pendingRepeats = new Map();
var rfQueue = async.priorityQueue(function (job, done) {
  if (job.repeat) {
    if (pendingRepeats.get(job.deviceKey) !== job) {
      done();
      return;
    }
    pendingRepeats.delete(job.deviceKey);
  }
  var started = Date.now();
  debug('RF send waited %d ms in the queue', started - job.queuedAt);
  execFile('python3', [path.join(__dirname, 'codesend'), '-p', '120', String(job.code)], function (err, stdout, stderr) {
    debug('RF sender ran for %d ms', Date.now() - started);
    if (err) {
      console.error('RF send failed:', (stderr || '').trim() || err.message);
    }
    done();
  });
}, 1);

module.exports = {

  sendRfCode: function (code, options) {
    var job = {
      code: code,
      queuedAt: Date.now(),
      deviceKey: options && String(options.deviceKey),
      repeat: options && options.repeat
    };
    // A fresh response replaces any resend that has not started for this device.
    if (job.repeat) {
      pendingRepeats.set(job.deviceKey, job);
    } else if (job.deviceKey !== undefined) {
      pendingRepeats.delete(job.deviceKey);
    }
    rfQueue.push(job, job.repeat ? 1 : 0);
  },

  // Encrypt data
  encryt: function (string,iv){
    var name = 'this is my secret';
    //var iv = '0223547894561235';
    var key = crypto.createHash('md5').update(name).digest('hex');
    var cipher = crypto.createCipheriv('aes-256-cbc',key,iv);
    //decipher = crypto.createDecipheriv('aes-256-cbc',key,iv);
    var crypted = cipher.update(string,'utf-8','hex');
        crypted += cipher.final('hex');
        return crypted;
  },
  connect:{
    host     : 'localhost',
    user     : 'switch',
    password : 'newswitch',
    database : 'switches'
  }
};
