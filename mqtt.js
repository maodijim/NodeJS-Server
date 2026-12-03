var exec = require('child_process').exec;
var functions = require('./functions');
var mysql = require('mysql');
var statusChange = require('./request');
var crypto = require("crypto");
var cron = require('crontab');
var mqtt = require('mqtt');
var fs = require('fs');
var configs = JSON.parse(fs.readFileSync('config.json', 'utf8'));

var connection = mysql.createConnection(functions.connect);

connection.query("SELECT * FROM id;",function(err,rows,fields){
  if(err) throw err;
  var id = crypto.createHash('sha1').update(rows[0].id).digest('hex');
  var client = mqtt.connect('mqtt://wswitch.net', {
    username: configs.mqtt_user,
    password: configs.mqtt_pass,
    resubscribe: false
  });
  client.on('error', function (error) {
    console.error('MQTT broker error:', error.message);
  });
  client.on('connect', function () {
    client.subscribe(id, function (error, granted) {
      if (error) {
        console.error('MQTT subscription failed:', error.message);
      } else if (!granted || !granted.length || granted[0].qos === 128) {
        console.error('MQTT broker rejected the device subscription.');
      } else {
        console.log('MQTT subscribed to the device topic.');
      }
    });
  });

  client.on('message',function(topic,message){
    if (topic !== id) return;
    var result = message.toString().split(" ");
    if(result[0].includes("change")){
      console.log('MQTT change received; checking cloud status.');
      statusChange.update();
    }else if (result[0].includes("time:")) {
        var schedule = result[0].substring(5).split(/-|\n/);
        var status = schedule[1];
        var deviceNum = schedule[0];
        if (schedule[3] == "every"){
            var time = schedule[2].split(":");
            var date = '';
            for(var i = 4; i<schedule.length-1; i++){
              date += schedule[i];
              if(i != schedule.length-2){
                date += ",";
              }
            }

            cron.load(function(err,crontab) {
              var job = crontab.create('node /home/pi/Public/NodeJS-Server/schedule.js ' + deviceNum + " " + status , '* ' + time[1] + " " +time[0] + ' * ' + date);
              crontab.save(function(err, crontab) {
              });
            });

        }else if(schedule[3] == "remove"){
          var time = schedule[2].split(":");
          var date = '';
          for(var i =4; i<schedule.length-1; i++){
            date += schedule[i];
            if(i != schedule.length-2){
              date += ",";
            }
          }

          cron.load(function(err,crontab){
            var job = crontab.create('node /home/pi/Public/NodeJS-Server/schedule.js ' + deviceNum + " " + status , '* ' + time[1] + " " +time[0] + ' * ' + date);
            crontab.remove(job);
          });
        }
        else{
          var command = "echo node /home/pi/Public/NodeJS-Server/schedule.js "+deviceNum+" "+status+" | at "+schedule[2]+" "+schedule[3];
          exec(command,function(error,stdout,stderr){});
        }


    }

  });
});
