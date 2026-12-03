/* Author: Wireless Switch
Version:1.2.7
*/

var express = require('express');
var router = express.Router();
var fs = require('fs');
var util = require('util');
var https = require('https');
var request = require('request');
var bodyParser = require('body-parser');
const exec = require('child_process').exec;
const execFileSync = require('child_process').execFileSync;
const execSync = require('child_process').execSync;
var path = require('path');
var crypto = require("crypto");
var mysql = require('mysql');
var functions = require('./functions');
var cloudAgent = new https.Agent({keepAlive: true});
var debug = util.debuglog('mqtt');
var lookupInProgress = false;
var lookupPending = false;

function finishLookup() {
  lookupInProgress = false;
  if (lookupPending) {
    lookupPending = false;
    module.exports.update();
  }
}

module.exports = {
  //var timeFrame = 1800;
  update: function(){
    // The cloud returns a snapshot. Read it once more if clicks arrive mid-sync.
    if (lookupInProgress) {
      lookupPending = true;
      return;
    }
    lookupInProgress = true;
    var url = 'https://www.wswitch.net/jsonTest.php';
    //var file = fs.readFileSync('/home/pi/Public/NodeJS-Server/file','utf8');
    var data;
    try {
      var file = execFileSync('python', [path.join(__dirname, 'functions.py')], {encoding: 'utf8'});
      data = JSON.parse(file);
    } catch (error) {
      console.error('MQTT could not read local device status:', error.message);
      finishLookup();
      return;
    }
    var newData =[];
    var id = data.id;
    var iv = crypto.randomBytes(16);
    var iv1 = iv.toString('hex');
    var uid = functions.encryt(id,iv);
    var connection = mysql.createConnection(functions.connect);

    function postStatus(statusData, callback) {
      var lookupStarted = Date.now();
      request.post({url:url,form:{data:statusData,uid:uid,iv:iv1},agent:cloudAgent,timeout:10000,followRedirect:false},function(err,res,body){
        debug('Cloud status lookup took %d ms', Date.now() - lookupStarted);
        try {
          callback(err,res,body);
        } finally {
          // Drain database updates so the next lookup compares against fresh local states.
          connection.end(finishLookup);
        }
      });
    }

    if(data.devices.length == 0){
      connection.query("truncate table devices",function(err,rows,fields){
        if(err) throw err;
      });
      postStatus('empty',function(err,res,body){
        //Server Changed
        if (!err && res.statusCode === 200 && body != 'empty') {
          var json = JSON.parse(body);
          data.devices = json;
          for(var i=0;i<data.devices.length;i++){
            connection.query("INSERT INTO `devices` (`device`,`status`,`codeON`,`codeOFF`,`nickname`) values (?,?,?,?,?)",[data.devices[i].device,data.devices[i].status,data.devices[i].codeON,data.devices[i].codeOFF,data.devices[i].nickname],function(err,rows,fields){
              if(err) throw err;
            });
          }
          var writeData = JSON.stringify(data);
          //fs.writeFileSync('file',writeData);
        }
      });
    }
    if(data.devices.length > 0){
      for(var i=0; i < data.devices.length;i++){
        newData.push({status:data.devices[i].status,nickname:data.devices[i].nickname});
      }
      newData = JSON.stringify(newData);
      postStatus(newData,function(err,res,body){
        if (!err && res.statusCode === 200) {
          body = typeof body === 'string' ? body.trim() : '';
          if(body == 'match'){
            console.log('MQTT status lookup returned match; no device command received.');
          }else if (body == 'update') {
            //Update New Version Software
            execSync('git checkout .');
            execSync('git pull');
            execSync('sudo chmod +x codesend RFSniffer1');
            setTimeout(exec('sudo pm2 reload mqtt'),1000);
            setTimeout(exec('sudo pm2 reload www'),5000);
            //execSync('sudo pm2 start /home/pi/Public/NodeJS-Server/mqtt.js');
            //execSync('sudo pm2 start /home/pi/Public/NodeJS-Server/bin/www');
          }else if (body.substr(0,5) == 'order') {
            //Device Order Change Handler
            var arr = body.split(/[:,]/);
            for(var i=0; i<data.devices.length;i++){
              connection.query("UPDATE `devices` SET `device`=?,`status`=?,`codeON`=?,`codeOFF`=?,`nickname`=? where id=?",[data.devices[i].device,data.devices[i].status,data.devices[i].codeON,data.devices[i].codeOFF,data.devices[i].nickname,arr[i+1]],function(err,rows,fields){
                if(err) throw err;
              });
            }
          }
          else{
            var json;
            try {
              json = JSON.parse(body);
            } catch (parseError) {
              console.error('MQTT status lookup did not return valid JSON:', parseError.message);
              return;
            }
            if (!Array.isArray(json)) {
              console.error('MQTT status lookup did not return a device list.');
              return;
            }
            if (data.devices.length === json.length) {
              for(var i=0;i<data.devices.length;i++){
                var device = data.devices[i];
                var status = json[i].status;
                if (status === "ON" || status === "OFF") {
                  var code = status === "ON" ? device.codeON : device.codeOFF;
                  var repeat = device.status === status;
                  functions.sendRfCode(code, {deviceKey: device.codeON, repeat: repeat});
                  if (!repeat) {
                    device.status = status;
                    connection.query("UPDATE `devices` SET `status`=? where codeON=?",[status,device.codeON],function(err,rows,fields){
                      if(err) throw err;
                    });
                  }
                }

                //Change Nick Name
                if(data.devices[i].nickname != json[i].nickname){
                  data.devices[i].nickname = json[i].nickname;
                  var writeData = JSON.stringify(data);
                  connection.query("UPDATE `devices` SET `nickname`=? where codeON=?",[data.devices[i].nickname,data.devices[i].codeON],function(err,rows,fields){
                    if(err) throw err;
                  });
                  /*fs.writeFile('file',writeData,(err) => {
                   if (err) console.log(err);;
                 });*/
                }
              }
            } else {
              console.log('MQTT status lookup returned a different device count; syncing the device list.');
              connection.query("truncate table devices",function(err,rows,fields){
                if(err) throw err;
              });
              for(var i=0;i<json.length;i++){
                var device = json[i];
                connection.query("INSERT INTO `devices` (`device`,`status`,`codeON`,`codeOFF`,`nickname`) values (?,?,?,?,?)",[device.device,device.status,device.codeON,device.codeOFF,device.nickname],function(err,rows,fields){
                  if(err) throw err;
                });
              }
            }
          }
        } else {
          console.error('MQTT status lookup failed:', err ? err.message : 'HTTP ' + res.statusCode);
        }
      });
    }
  }
}
